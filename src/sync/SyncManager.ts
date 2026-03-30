import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConflictResolver, ConflictResolutionStrategy } from './ConflictResolver';
import { IncrementalSync } from './IncrementalSync';
import { SyncState, SyncStatus, SyncPriority } from './SyncState';

export interface SyncOperation {
  id: string;
  type: 'create' | 'update' | 'delete';
  entityType: string;
  entityId: string;
  data: any;
  timestamp: Date;
  userId: string;
  deviceId?: string;
  priority: SyncPriority;
  metadata?: Record<string, any>;
}

export interface SyncResult {
  success: boolean;
  operationId: string;
  conflicts?: any[];
  error?: string;
  syncedAt?: Date;
  serverVersion?: number;
}

export interface SyncSession {
  id: string;
  userId: string;
  deviceId?: string;
  startTime: Date;
  endTime?: Date;
  status: SyncStatus;
  operations: SyncOperation[];
  results: SyncResult[];
  conflicts: any[];
  metrics: SyncMetrics;
}

export interface SyncMetrics {
  totalOperations: number;
  successfulOperations: number;
  failedOperations: number;
  conflictsResolved: number;
  conflictsPending: number;
  syncDuration: number;
  dataTransferred: number;
  compressionRatio?: number;
}

export interface SyncConfig {
  maxConcurrentOperations: number;
  batchSize: number;
  retryAttempts: number;
  retryDelay: number;
  conflictResolutionStrategy: ConflictResolutionStrategy;
  enableCompression: boolean;
  enableEncryption: boolean;
  syncInterval: number;
  offlineQueueSize: number;
}

@Injectable()
export class SyncManager {
  private readonly logger = new Logger(SyncManager.name);
  private readonly activeSessions: Map<string, SyncSession> = new Map();
  private readonly operationQueue: SyncOperation[] = [];
  private readonly config: SyncConfig;

  constructor(
    private readonly configService: ConfigService,
    private readonly conflictResolver: ConflictResolver,
    private readonly incrementalSync: IncrementalSync,
    private readonly syncState: SyncState,
  ) {
    this.config = this.initializeConfig();
    this.startBackgroundSync();
  }

  private initializeConfig(): SyncConfig {
    return {
      maxConcurrentOperations: this.configService.get<number>('SYNC_MAX_CONCURRENT', 10),
      batchSize: this.configService.get<number>('SYNC_BATCH_SIZE', 100),
      retryAttempts: this.configService.get<number>('SYNC_RETRY_ATTEMPTS', 3),
      retryDelay: this.configService.get<number>('SYNC_RETRY_DELAY', 1000),
      conflictResolutionStrategy: this.configService.get<ConflictResolutionStrategy>(
        'SYNC_CONFLICT_STRATEGY',
        ConflictResolutionStrategy.LAST_WRITE_WINS
      ),
      enableCompression: this.configService.get<boolean>('SYNC_ENABLE_COMPRESSION', true),
      enableEncryption: this.configService.get<boolean>('SYNC_ENABLE_ENCRYPTION', false),
      syncInterval: this.configService.get<number>('SYNC_INTERVAL', 30000),
      offlineQueueSize: this.configService.get<number>('SYNC_OFFLINE_QUEUE_SIZE', 1000),
    };
  }

  async startSyncSession(
    userId: string,
    deviceId?: string,
    priority: SyncPriority = SyncPriority.NORMAL
  ): Promise<string> {
    const sessionId = this.generateSessionId();
    const session: SyncSession = {
      id: sessionId,
      userId,
      deviceId,
      startTime: new Date(),
      status: SyncStatus.IN_PROGRESS,
      operations: [],
      results: [],
      conflicts: [],
      metrics: {
        totalOperations: 0,
        successfulOperations: 0,
        failedOperations: 0,
        conflictsResolved: 0,
        conflictsPending: 0,
        syncDuration: 0,
        dataTransferred: 0,
      },
    };

    this.activeSessions.set(sessionId, session);
    this.logger.log(`Started sync session ${sessionId} for user ${userId}`);

    return sessionId;
  }

  async addOperation(
    sessionId: string,
    operation: Omit<SyncOperation, 'id' | 'timestamp'>
  ): Promise<string> {
    const session = this.activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Sync session ${sessionId} not found`);
    }

    const syncOperation: SyncOperation = {
      ...operation,
      id: this.generateOperationId(),
      timestamp: new Date(),
    };

    session.operations.push(syncOperation);
    session.metrics.totalOperations++;

    this.logger.debug(`Added operation ${syncOperation.id} to session ${sessionId}`);
    return syncOperation.id;
  }

  async executeSync(sessionId: string): Promise<SyncResult[]> {
    const session = this.activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Sync session ${sessionId} not found`);
    }

    const startTime = Date.now();
    session.status = SyncStatus.IN_PROGRESS;

    try {
      const results: SyncResult[] = [];
      const operations = this.prioritizeOperations(session.operations);

      for (let i = 0; i < operations.length; i += this.config.batchSize) {
        const batch = operations.slice(i, i + this.config.batchSize);
        const batchResults = await this.processBatch(batch, session);
        results.push(...batchResults);

        if (batchResults.some(result => !result.success)) {
          this.logger.warn(`Some operations failed in batch ${i / this.config.batchSize + 1}`);
        }
      }

      session.endTime = new Date();
      session.status = SyncStatus.COMPLETED;
      session.results = results;
      session.metrics.syncDuration = Date.now() - startTime;
      session.metrics.successfulOperations = results.filter(r => r.success).length;
      session.metrics.failedOperations = results.filter(r => !r.success).length;

      this.logger.log(`Completed sync session ${sessionId} with ${results.length} operations`);
      return results;
    } catch (error) {
      session.status = SyncStatus.FAILED;
      session.endTime = new Date();
      this.logger.error(`Sync session ${sessionId} failed:`, error);
      throw error;
    }
  }

  private prioritizeOperations(operations: SyncOperation[]): SyncOperation[] {
    return operations.sort((a, b) => {
      const priorityOrder = {
        [SyncPriority.CRITICAL]: 0,
        [SyncPriority.HIGH]: 1,
        [SyncPriority.NORMAL]: 2,
        [SyncPriority.LOW]: 3,
      };

      if (priorityOrder[a.priority] !== priorityOrder[b.priority]) {
        return priorityOrder[a.priority] - priorityOrder[b.priority];
      }

      return a.timestamp.getTime() - b.timestamp.getTime();
    });
  }

  private async processBatch(
    operations: SyncOperation[],
    session: SyncSession
  ): Promise<SyncResult[]> {
    const results: SyncResult[] = [];
    const concurrentOperations = Math.min(operations.length, this.config.maxConcurrentOperations);

    for (let i = 0; i < operations.length; i += concurrentOperations) {
      const batch = operations.slice(i, i + concurrentOperations);
      const batchPromises = batch.map(operation => this.executeOperation(operation, session));
      
      try {
        const batchResults = await Promise.allSettled(batchPromises);
        
        batchResults.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            results.push(result.value);
          } else {
            results.push({
              success: false,
              operationId: batch[index].id,
              error: result.reason?.message || 'Operation failed',
            });
          }
        });
      } catch (error) {
        this.logger.error(`Batch processing failed:`, error);
        batch.forEach(operation => {
          results.push({
            success: false,
            operationId: operation.id,
            error: 'Batch processing failed',
          });
        });
      }
    }

    return results;
  }

  private async executeOperation(
    operation: SyncOperation,
    session: SyncSession
  ): Promise<SyncResult> {
    try {
      const conflicts = await this.detectConflicts(operation);
      
      if (conflicts.length > 0) {
        const resolution = await this.resolveConflicts(operation, conflicts);
        if (!resolution.success) {
          session.conflicts.push(...conflicts);
          session.metrics.conflictsPending += conflicts.length;
          
          return {
            success: false,
            operationId: operation.id,
            conflicts,
            error: 'Unresolved conflicts',
          };
        }
        
        session.metrics.conflictsResolved += conflicts.length;
        operation.data = resolution.resolvedData;
      }

      const result = await this.applyOperation(operation);
      
      if (result.success) {
        await this.syncState.updateLastSyncVersion(
          operation.entityType,
          operation.entityId,
          result.serverVersion || 1
        );
      }

      return result;
    } catch (error) {
      this.logger.error(`Operation ${operation.id} failed:`, error);
      
      if (this.shouldRetry(operation)) {
        return await this.retryOperation(operation, session);
      }

      return {
        success: false,
        operationId: operation.id,
        error: error.message || 'Operation failed',
      };
    }
  }

  private async detectConflicts(operation: SyncOperation): Promise<any[]> {
    const lastSyncVersion = await this.syncState.getLastSyncVersion(
      operation.entityType,
      operation.entityId
    );

    if (!lastSyncVersion) {
      return [];
    }

    const serverVersion = await this.getServerVersion(operation.entityType, operation.entityId);
    
    if (serverVersion && serverVersion.version !== lastSyncVersion.version) {
      return [{
        type: 'version_mismatch',
        clientVersion: lastSyncVersion.version,
        serverVersion: serverVersion.version,
        serverData: serverVersion.data,
        clientData: operation.data,
      }];
    }

    return [];
  }

  private async resolveConflicts(
    operation: SyncOperation,
    conflicts: any[]
  ): Promise<{ success: boolean; resolvedData: any }> {
    try {
      const resolution = await this.conflictResolver.resolve(
        operation.data,
        conflicts[0].serverData,
        this.config.conflictResolutionStrategy
      );

      return {
        success: true,
        resolvedData: resolution,
      };
    } catch (error) {
      this.logger.error(`Conflict resolution failed for operation ${operation.id}:`, error);
      return {
        success: false,
        resolvedData: operation.data,
      };
    }
  }

  private async applyOperation(operation: SyncOperation): Promise<SyncResult> {
    try {
      let result: SyncResult;

      switch (operation.type) {
        case 'create':
          result = await this.createEntity(operation);
          break;
        case 'update':
          result = await this.updateEntity(operation);
          break;
        case 'delete':
          result = await this.deleteEntity(operation);
          break;
        default:
          throw new Error(`Unsupported operation type: ${operation.type}`);
      }

      return result;
    } catch (error) {
      return {
        success: false,
        operationId: operation.id,
        error: error.message || 'Operation application failed',
      };
    }
  }

  private async createEntity(operation: SyncOperation): Promise<SyncResult> {
    const serverVersion = await this.createServerEntity(operation);
    
    return {
      success: true,
      operationId: operation.id,
      syncedAt: new Date(),
      serverVersion: serverVersion.version,
    };
  }

  private async updateEntity(operation: SyncOperation): Promise<SyncResult> {
    const serverVersion = await this.updateServerEntity(operation);
    
    return {
      success: true,
      operationId: operation.id,
      syncedAt: new Date(),
      serverVersion: serverVersion.version,
    };
  }

  private async deleteEntity(operation: SyncOperation): Promise<SyncResult> {
    await this.deleteServerEntity(operation);
    
    return {
      success: true,
      operationId: operation.id,
      syncedAt: new Date(),
    };
  }

  private async getServerVersion(entityType: string, entityId: string): Promise<any> {
    return await this.incrementalSync.getServerVersion(entityType, entityId);
  }

  private async createServerEntity(operation: SyncOperation): Promise<any> {
    return await this.incrementalSync.createServerEntity(operation);
  }

  private async updateServerEntity(operation: SyncOperation): Promise<any> {
    return await this.incrementalSync.updateServerEntity(operation);
  }

  private async deleteServerEntity(operation: SyncOperation): Promise<void> {
    return await this.incrementalSync.deleteServerEntity(operation);
  }

  private shouldRetry(operation: SyncOperation): boolean {
    return operation.priority === SyncPriority.CRITICAL || 
           operation.priority === SyncPriority.HIGH;
  }

  private async retryOperation(
    operation: SyncOperation,
    session: SyncSession
  ): Promise<SyncResult> {
    for (let attempt = 1; attempt <= this.config.retryAttempts; attempt++) {
      try {
        await new Promise(resolve => setTimeout(resolve, this.config.retryDelay * attempt));
        return await this.executeOperation(operation, session);
      } catch (error) {
        this.logger.warn(`Retry ${attempt} failed for operation ${operation.id}:`, error);
      }
    }

    return {
      success: false,
      operationId: operation.id,
      error: `Operation failed after ${this.config.retryAttempts} retries`,
    };
  }

  async getSyncSession(sessionId: string): Promise<SyncSession | null> {
    return this.activeSessions.get(sessionId) || null;
  }

  async getUserSyncSessions(userId: string): Promise<SyncSession[]> {
    return Array.from(this.activeSessions.values())
      .filter(session => session.userId === userId);
  }

  async cancelSyncSession(sessionId: string): Promise<void> {
    const session = this.activeSessions.get(sessionId);
    if (session) {
      session.status = SyncStatus.CANCELLED;
      session.endTime = new Date();
      this.logger.log(`Cancelled sync session ${sessionId}`);
    }
  }

  async pauseSyncSession(sessionId: string): Promise<void> {
    const session = this.activeSessions.get(sessionId);
    if (session) {
      session.status = SyncStatus.PAUSED;
      this.logger.log(`Paused sync session ${sessionId}`);
    }
  }

  async resumeSyncSession(sessionId: string): Promise<void> {
    const session = this.activeSessions.get(sessionId);
    if (session && session.status === SyncStatus.PAUSED) {
      session.status = SyncStatus.IN_PROGRESS;
      this.logger.log(`Resumed sync session ${sessionId}`);
    }
  }

  async getSyncMetrics(userId?: string): Promise<{
    totalSessions: number;
    activeSessions: number;
    completedSessions: number;
    failedSessions: number;
    averageSyncTime: number;
    totalOperations: number;
    successRate: number;
  }> {
    const sessions = userId 
      ? Array.from(this.activeSessions.values()).filter(s => s.userId === userId)
      : Array.from(this.activeSessions.values());

    const completedSessions = sessions.filter(s => s.status === SyncStatus.COMPLETED);
    const failedSessions = sessions.filter(s => s.status === SyncStatus.FAILED);
    const activeSessions = sessions.filter(s => s.status === SyncStatus.IN_PROGRESS);

    const totalOperations = sessions.reduce((sum, s) => sum + s.metrics.totalOperations, 0);
    const successfulOperations = sessions.reduce((sum, s) => sum + s.metrics.successfulOperations, 0);
    const successRate = totalOperations > 0 ? (successfulOperations / totalOperations) * 100 : 0;

    const averageSyncTime = completedSessions.length > 0
      ? completedSessions.reduce((sum, s) => sum + s.metrics.syncDuration, 0) / completedSessions.length
      : 0;

    return {
      totalSessions: sessions.length,
      activeSessions: activeSessions.length,
      completedSessions: completedSessions.length,
      failedSessions: failedSessions.length,
      averageSyncTime,
      totalOperations,
      successRate,
    };
  }

  async cleanupOldSessions(maxAge: number = 24 * 60 * 60 * 1000): Promise<void> {
    const now = Date.now();
    const sessionsToRemove: string[] = [];

    for (const [sessionId, session] of this.activeSessions) {
      const age = now - session.startTime.getTime();
      if (age > maxAge && (session.status === SyncStatus.COMPLETED || session.status === SyncStatus.FAILED)) {
        sessionsToRemove.push(sessionId);
      }
    }

    sessionsToRemove.forEach(sessionId => {
      this.activeSessions.delete(sessionId);
      this.logger.log(`Cleaned up old sync session ${sessionId}`);
    });
  }

  private startBackgroundSync(): void {
    setInterval(async () => {
      try {
        await this.processOfflineQueue();
        await this.cleanupOldSessions();
      } catch (error) {
        this.logger.error('Background sync error:', error);
      }
    }, this.config.syncInterval);
  }

  private async processOfflineQueue(): Promise<void> {
    if (this.operationQueue.length === 0) {
      return;
    }

    const batch = this.operationQueue.splice(0, this.config.batchSize);
    
    this.logger.log(`Processing offline queue with ${batch.length} operations`);
    
    for (const operation of batch) {
      try {
        await this.executeOperation(operation, {} as SyncSession);
      } catch (error) {
        this.logger.error(`Offline operation failed:`, error);
      }
    }
  }

  async queueOfflineOperation(operation: Omit<SyncOperation, 'id' | 'timestamp'>): Promise<void> {
    if (this.operationQueue.length >= this.config.offlineQueueSize) {
      this.operationQueue.shift();
    }

    this.operationQueue.push({
      ...operation,
      id: this.generateOperationId(),
      timestamp: new Date(),
    });
  }

  private generateSessionId(): string {
    return `sync_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private generateOperationId(): string {
    return `op_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  async getSyncStatus(sessionId: string): Promise<SyncStatus | null> {
    const session = this.activeSessions.get(sessionId);
    return session ? session.status : null;
  }

  async getSyncProgress(sessionId: string): Promise<{
    total: number;
    completed: number;
    percentage: number;
    estimatedTimeRemaining?: number;
  }> {
    const session = this.activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Sync session ${sessionId} not found`);
    }

    const total = session.metrics.totalOperations;
    const completed = session.metrics.successfulOperations + session.metrics.failedOperations;
    const percentage = total > 0 ? (completed / total) * 100 : 0;

    let estimatedTimeRemaining: number | undefined;
    if (session.status === SyncStatus.IN_PROGRESS && completed > 0) {
      const elapsedTime = Date.now() - session.startTime.getTime();
      const averageTimePerOperation = elapsedTime / completed;
      const remainingOperations = total - completed;
      estimatedTimeRemaining = remainingOperations * averageTimePerOperation;
    }

    return {
      total,
      completed,
      percentage,
      estimatedTimeRemaining,
    };
  }
}
