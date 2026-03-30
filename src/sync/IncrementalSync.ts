import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface SyncVersion {
  entityType: string;
  entityId: string;
  version: number;
  timestamp: Date;
  checksum?: string;
  metadata?: Record<string, any>;
}

export interface SyncDelta {
  entityType: string;
  entityId: string;
  operation: 'create' | 'update' | 'delete';
  data: any;
  version: number;
  timestamp: Date;
  userId: string;
  deviceId?: string;
}

export interface IncrementalSyncResult {
  success: boolean;
  deltas: SyncDelta[];
  lastSyncVersion?: number;
  nextSyncToken?: string;
  hasMore: boolean;
  processed: number;
  total: number;
  error?: string;
}

export interface SyncCheckpoint {
  id: string;
  userId: string;
  deviceId?: string;
  entityType?: string;
  lastVersion: number;
  lastSyncTime: Date;
  syncToken?: string;
  metadata?: Record<string, any>;
}

export interface SyncBatch {
  id: string;
  deltas: SyncDelta[];
  checkpoint: SyncCheckpoint;
  processedAt?: Date;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  error?: string;
}

@Injectable()
export class IncrementalSync {
  private readonly logger = new Logger(IncrementalSync.name);
  private readonly versionCache: Map<string, SyncVersion> = new Map();
  private readonly deltaQueue: SyncDelta[] = [];
  private readonly checkpoints: Map<string, SyncCheckpoint> = new Map();
  private readonly batches: Map<string, SyncBatch> = new Map();

  constructor(private readonly configService: ConfigService) {
    this.startBackgroundProcessor();
  }

  async getServerVersion(entityType: string, entityId: string): Promise<SyncVersion | null> {
    const cacheKey = `${entityType}:${entityId}`;
    let version = this.versionCache.get(cacheKey);

    if (!version) {
      version = await this.fetchServerVersion(entityType, entityId);
      if (version) {
        this.versionCache.set(cacheKey, version);
      }
    }

    return version || null;
  }

  private async fetchServerVersion(entityType: string, entityId: string): Promise<SyncVersion | null> {
    try {
      const response = await this.fetchEntityFromServer(entityType, entityId);
      
      if (response) {
        return {
          entityType,
          entityId,
          version: response.version || 1,
          timestamp: new Date(response.updatedAt || response.createdAt || Date.now()),
          checksum: this.calculateChecksum(response),
          metadata: {
            lastModified: response.updatedAt,
            deleted: response.deleted || false,
          },
        };
      }

      return null;
    } catch (error) {
      this.logger.error(`Failed to fetch server version for ${entityType}:${entityId}:`, error);
      return null;
    }
  }

  private async fetchEntityFromServer(entityType: string, entityId: string): Promise<any> {
    const baseUrl = this.configService.get<string>('API_BASE_URL', 'http://localhost:3000');
    const url = `${baseUrl}/api/${entityType}/${entityId}`;

    try {
      const response = await fetch(url);
      if (response.ok) {
        return await response.json();
      } else if (response.status === 404) {
        return null;
      } else {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
    } catch (error) {
      this.logger.error(`Failed to fetch entity from server:`, error);
      throw error;
    }
  }

  async getIncrementalDeltas(
    userId: string,
    entityType?: string,
    sinceVersion?: number,
    sinceTimestamp?: Date,
    syncToken?: string,
    limit: number = 100
  ): Promise<IncrementalSyncResult> {
    try {
      let deltas: SyncDelta[] = [];
      let hasMore = false;
      let nextSyncToken: string | undefined;
      let lastSyncVersion: number | undefined;

      if (syncToken) {
        const result = await this.getDeltasFromSyncToken(syncToken, limit);
        deltas = result.deltas;
        hasMore = result.hasMore;
        nextSyncToken = result.nextToken;
        lastSyncVersion = result.lastVersion;
      } else {
        const checkpoint = await this.getOrCreateCheckpoint(userId, entityType);
        const query = this.buildDeltaQuery(checkpoint, sinceVersion, sinceTimestamp, limit);
        
        const result = await this.queryDeltas(query);
        deltas = result.deltas;
        hasMore = result.hasMore;
        lastSyncVersion = Math.max(...deltas.map(d => d.version), checkpoint.lastVersion);

        if (hasMore) {
          nextSyncToken = this.generateSyncToken(checkpoint, lastSyncVersion);
        }
      }

      const processed = deltas.length;
      const total = await this.countTotalDeltas(userId, entityType, sinceVersion, sinceTimestamp);

      this.logger.debug(`Retrieved ${processed} deltas for user ${userId} (total: ${total})`);

      return {
        success: true,
        deltas,
        lastSyncVersion,
        nextSyncToken,
        hasMore,
        processed,
        total,
      };
    } catch (error) {
      this.logger.error(`Failed to get incremental deltas:`, error);
      return {
        success: false,
        deltas: [],
        hasMore: false,
        processed: 0,
        total: 0,
        error: error.message,
      };
    }
  }

  private async getOrCreateCheckpoint(
    userId: string,
    entityType?: string
  ): Promise<SyncCheckpoint> {
    const checkpointId = `${userId}:${entityType || 'all'}`;
    let checkpoint = this.checkpoints.get(checkpointId);

    if (!checkpoint) {
      checkpoint = await this.createCheckpoint(userId, entityType);
      this.checkpoints.set(checkpointId, checkpoint);
    }

    return checkpoint;
  }

  private async createCheckpoint(
    userId: string,
    entityType?: string
  ): Promise<SyncCheckpoint> {
    const checkpoint: SyncCheckpoint = {
      id: this.generateCheckpointId(),
      userId,
      deviceId: this.configService.get<string>('DEVICE_ID'),
      entityType,
      lastVersion: 0,
      lastSyncTime: new Date(0),
    };

    return checkpoint;
  }

  private buildDeltaQuery(
    checkpoint: SyncCheckpoint,
    sinceVersion?: number,
    sinceTimestamp?: Date,
    limit?: number
  ): any {
    const query: any = {
      userId: checkpoint.userId,
      limit: limit || 100,
    };

    if (checkpoint.entityType) {
      query.entityType = checkpoint.entityType;
    }

    if (sinceVersion) {
      query.sinceVersion = sinceVersion;
    } else if (checkpoint.lastVersion > 0) {
      query.sinceVersion = checkpoint.lastVersion;
    }

    if (sinceTimestamp) {
      query.sinceTimestamp = sinceTimestamp.toISOString();
    } else if (checkpoint.lastSyncTime.getTime() > 0) {
      query.sinceTimestamp = checkpoint.lastSyncTime.toISOString();
    }

    return query;
  }

  private async queryDeltas(query: any): Promise<{
    deltas: SyncDelta[];
    hasMore: boolean;
    lastVersion?: number;
  }> {
    try {
      const baseUrl = this.configService.get<string>('API_BASE_URL', 'http://localhost:3000');
      const url = `${baseUrl}/api/sync/deltas`;
      
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(query),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const result = await response.json();
      
      return {
        deltas: result.deltas || [],
        hasMore: result.hasMore || false,
        lastVersion: result.lastVersion,
      };
    } catch (error) {
      this.logger.error('Failed to query deltas:', error);
      return {
        deltas: [],
        hasMore: false,
      };
    }
  }

  private async getDeltasFromSyncToken(
    syncToken: string,
    limit: number
  ): Promise<{
    deltas: SyncDelta[];
    hasMore: boolean;
    nextToken?: string;
    lastVersion?: number;
  }> {
    const tokenData = this.parseSyncToken(syncToken);
    const query = this.buildDeltaQuery(tokenData.checkpoint, tokenData.lastVersion, undefined, limit);
    
    const result = await this.queryDeltas(query);
    
    return {
      ...result,
      nextToken: result.hasMore ? this.generateSyncToken(tokenData.checkpoint, result.lastVersion) : undefined,
    };
  }

  private parseSyncToken(syncToken: string): any {
    try {
      const decoded = Buffer.from(syncToken, 'base64').toString('utf-8');
      return JSON.parse(decoded);
    } catch (error) {
      throw new Error('Invalid sync token');
    }
  }

  private generateSyncToken(checkpoint: SyncCheckpoint, lastVersion?: number): string {
    const tokenData = {
      checkpoint,
      lastVersion: lastVersion || checkpoint.lastVersion,
      timestamp: Date.now(),
    };

    return Buffer.from(JSON.stringify(tokenData)).toString('base64');
  }

  private async countTotalDeltas(
    userId: string,
    entityType?: string,
    sinceVersion?: number,
    sinceTimestamp?: Date
  ): Promise<number> {
    try {
      const query = this.buildDeltaQuery(
        await this.getOrCreateCheckpoint(userId, entityType),
        sinceVersion,
        sinceTimestamp
      );
      
      const baseUrl = this.configService.get<string>('API_BASE_URL', 'http://localhost:3000');
      const url = `${baseUrl}/api/sync/deltas/count`;
      
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(query),
      });

      if (response.ok) {
        const result = await response.json();
        return result.count || 0;
      }

      return 0;
    } catch (error) {
      this.logger.error('Failed to count total deltas:', error);
      return 0;
    }
  }

  async applyDeltas(deltas: SyncDelta[]): Promise<{
    success: boolean;
    applied: number;
    failed: number;
    errors: string[];
  }> {
    const results = {
      success: true,
      applied: 0,
      failed: 0,
      errors: [] as string[],
    };

    for (const delta of deltas) {
      try {
        await this.applyDelta(delta);
        results.applied++;
      } catch (error) {
        results.failed++;
        results.errors.push(`${delta.entityType}:${delta.entityId} - ${error.message}`);
        results.success = false;
      }
    }

    this.logger.log(`Applied ${results.applied} deltas, ${results.failed} failed`);
    return results;
  }

  private async applyDelta(delta: SyncDelta): Promise<void> {
    const cacheKey = `${delta.entityType}:${delta.entityId}`;
    const currentVersion = this.versionCache.get(cacheKey);

    switch (delta.operation) {
      case 'create':
        if (!currentVersion) {
          await this.createEntityFromDelta(delta);
          this.updateVersionCache(delta.entityType, delta.entityId, delta.version, delta.timestamp);
        }
        break;

      case 'update':
        if (!currentVersion || currentVersion.version < delta.version) {
          await this.updateEntityFromDelta(delta);
          this.updateVersionCache(delta.entityType, delta.entityId, delta.version, delta.timestamp);
        }
        break;

      case 'delete':
        if (!currentVersion || currentVersion.version <= delta.version) {
          await this.deleteEntityFromDelta(delta);
          this.versionCache.delete(cacheKey);
        }
        break;
    }
  }

  private async createEntityFromDelta(delta: SyncDelta): Promise<void> {
    this.logger.debug(`Creating entity ${delta.entityType}:${delta.entityId} from delta`);
  }

  private async updateEntityFromDelta(delta: SyncDelta): Promise<void> {
    this.logger.debug(`Updating entity ${delta.entityType}:${delta.entityId} from delta`);
  }

  private async deleteEntityFromDelta(delta: SyncDelta): Promise<void> {
    this.logger.debug(`Deleting entity ${delta.entityType}:${delta.entityId} from delta`);
  }

  private updateVersionCache(
    entityType: string,
    entityId: string,
    version: number,
    timestamp: Date
  ): void {
    const cacheKey = `${entityType}:${entityId}`;
    this.versionCache.set(cacheKey, {
      entityType,
      entityId,
      version,
      timestamp,
    });
  }

  async createServerEntity(operation: any): Promise<SyncVersion> {
    const entityType = operation.entityType;
    const entityId = operation.entityId;
    const data = operation.data;

    try {
      const baseUrl = this.configService.get<string>('API_BASE_URL', 'http://localhost:3000');
      const url = `${baseUrl}/api/${entityType}`;
      
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const result = await response.json();
      const version = result.version || 1;

      this.updateVersionCache(entityType, entityId, version, new Date());

      return {
        entityType,
        entityId,
        version,
        timestamp: new Date(),
        checksum: this.calculateChecksum(result),
      };
    } catch (error) {
      this.logger.error(`Failed to create server entity ${entityType}:${entityId}:`, error);
      throw error;
    }
  }

  async updateServerEntity(operation: any): Promise<SyncVersion> {
    const entityType = operation.entityType;
    const entityId = operation.entityId;
    const data = operation.data;

    try {
      const baseUrl = this.configService.get<string>('API_BASE_URL', 'http://localhost:3000');
      const url = `${baseUrl}/api/${entityType}/${entityId}`;
      
      const response = await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const result = await response.json();
      const version = result.version || 1;

      this.updateVersionCache(entityType, entityId, version, new Date());

      return {
        entityType,
        entityId,
        version,
        timestamp: new Date(),
        checksum: this.calculateChecksum(result),
      };
    } catch (error) {
      this.logger.error(`Failed to update server entity ${entityType}:${entityId}:`, error);
      throw error;
    }
  }

  async deleteServerEntity(operation: any): Promise<void> {
    const entityType = operation.entityType;
    const entityId = operation.entityId;

    try {
      const baseUrl = this.configService.get<string>('API_BASE_URL', 'http://localhost:3000');
      const url = `${baseUrl}/api/${entityType}/${entityId}`;
      
      const response = await fetch(url, {
        method: 'DELETE',
      });

      if (!response.ok && response.status !== 404) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const cacheKey = `${entityType}:${entityId}`;
      this.versionCache.delete(cacheKey);
    } catch (error) {
      this.logger.error(`Failed to delete server entity ${entityType}:${entityId}:`, error);
      throw error;
    }
  }

  async recordDelta(delta: SyncDelta): Promise<void> {
    this.deltaQueue.push(delta);
    
    if (this.deltaQueue.length > 1000) {
      this.deltaQueue.shift();
    }

    this.logger.debug(`Recorded delta for ${delta.entityType}:${delta.entityId}`);
  }

  private calculateChecksum(data: any): string {
    const crypto = require('crypto');
    const dataString = JSON.stringify(data);
    return crypto.createHash('md5').update(dataString).digest('hex');
  }

  async createBatch(
    userId: string,
    deltas: SyncDelta[],
    entityType?: string
  ): Promise<string> {
    const checkpoint = await this.getOrCreateCheckpoint(userId, entityType);
    
    const batch: SyncBatch = {
      id: this.generateBatchId(),
      deltas,
      checkpoint,
      status: 'pending',
    };

    this.batches.set(batch.id, batch);
    this.logger.log(`Created batch ${batch.id} with ${deltas.length} deltas`);

    return batch.id;
  }

  async processBatch(batchId: string): Promise<void> {
    const batch = this.batches.get(batchId);
    if (!batch) {
      throw new Error(`Batch ${batchId} not found`);
    }

    batch.status = 'processing';

    try {
      const result = await this.applyDeltas(batch.deltas);
      
      if (result.success) {
        batch.status = 'completed';
        batch.processedAt = new Date();
        
        await this.updateCheckpoint(batch.checkpoint, batch.deltas);
      } else {
        batch.status = 'failed';
        batch.error = result.errors.join('; ');
      }
    } catch (error) {
      batch.status = 'failed';
      batch.error = error.message;
    }

    this.logger.log(`Processed batch ${batchId}: ${batch.status}`);
  }

  private async updateCheckpoint(checkpoint: SyncCheckpoint, deltas: SyncDelta[]): Promise<void> {
    const lastDelta = deltas.reduce((latest, delta) => 
      delta.timestamp > latest.timestamp ? delta : latest
    );

    checkpoint.lastVersion = Math.max(...deltas.map(d => d.version), checkpoint.lastVersion);
    checkpoint.lastSyncTime = lastDelta.timestamp;

    const checkpointId = `${checkpoint.userId}:${checkpoint.entityType || 'all'}`;
    this.checkpoints.set(checkpointId, checkpoint);
  }

  private startBackgroundProcessor(): void {
    setInterval(async () => {
      await this.processPendingBatches();
      await this.cleanupOldData();
    }, 30000);
  }

  private async processPendingBatches(): Promise<void> {
    const pendingBatches = Array.from(this.batches.values())
      .filter(batch => batch.status === 'pending');

    for (const batch of pendingBatches) {
      try {
        await this.processBatch(batch.id);
      } catch (error) {
        this.logger.error(`Failed to process batch ${batch.id}:`, error);
      }
    }
  }

  private async cleanupOldData(): Promise<void> {
    const maxAge = 24 * 60 * 60 * 1000; // 24 hours
    const now = Date.now();

    for (const [key, version] of this.versionCache) {
      if (now - version.timestamp.getTime() > maxAge) {
        this.versionCache.delete(key);
      }
    }

    for (const [key, checkpoint] of this.checkpoints) {
      if (now - checkpoint.lastSyncTime.getTime() > maxAge * 7) { // 7 days
        this.checkpoints.delete(key);
      }
    }
  }

  private generateCheckpointId(): string {
    return `checkpoint_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private generateBatchId(): string {
    return `batch_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  async getSyncMetrics(): Promise<{
    versionCacheSize: number;
    deltaQueueSize: number;
    activeBatches: number;
    checkpointCount: number;
  }> {
    return {
      versionCacheSize: this.versionCache.size,
      deltaQueueSize: this.deltaQueue.length,
      activeBatches: this.batches.size,
      checkpointCount: this.checkpoints.size,
    };
  }
}
