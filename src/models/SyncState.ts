import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export enum SyncStatus {
  PENDING = 'pending',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
  PAUSED = 'paused',
}

export enum SyncPriority {
  CRITICAL = 'critical',
  HIGH = 'high',
  NORMAL = 'normal',
  LOW = 'low',
}

export enum SyncDirection {
  UPLOAD = 'upload',
  DOWNLOAD = 'download',
  BIDIRECTIONAL = 'bidirectional',
}

export interface SyncStateEntity {
  entityType: string;
  entityId: string;
  version: number;
  lastSyncVersion: number;
  lastSyncTime: Date;
  syncStatus: SyncStatus;
  syncDirection: SyncDirection;
  priority: SyncPriority;
  checksum?: string;
  metadata?: Record<string, any>;
  conflictCount: number;
  lastConflictTime?: Date;
  retryCount: number;
  maxRetries: number;
  nextRetryTime?: Date;
}

export interface SyncSessionState {
  sessionId: string;
  userId: string;
  deviceId?: string;
  startTime: Date;
  endTime?: Date;
  status: SyncStatus;
  totalEntities: number;
  processedEntities: number;
  failedEntities: number;
  conflictEntities: number;
  bytesTransferred: number;
  estimatedBytesTotal?: number;
  currentOperation?: string;
  error?: string;
  metadata?: Record<string, any>;
}

export interface SyncQueueItem {
  id: string;
  entityType: string;
  entityId: string;
  operation: 'sync' | 'upload' | 'download' | 'delete';
  priority: SyncPriority;
  userId: string;
  deviceId?: string;
  addedAt: Date;
  scheduledAt?: Date;
  attempts: number;
  maxAttempts: number;
  error?: string;
  metadata?: Record<string, any>;
}

export interface SyncStatistics {
  totalEntities: number;
  syncedEntities: number;
  pendingEntities: number;
  failedEntities: number;
  conflictEntities: number;
  averageSyncTime: number;
  totalBytesTransferred: number;
  successRate: number;
  lastSyncTime?: Date;
  entitiesByType: Record<string, number>;
  entitiesByStatus: Record<SyncStatus, number>;
  entitiesByPriority: Record<SyncPriority, number>;
}

@Injectable()
export class SyncState {
  private readonly logger = new Logger(SyncState.name);
  private readonly entityStates: Map<string, SyncStateEntity> = new Map();
  private readonly sessionStates: Map<string, SyncSessionState> = new Map();
  private readonly syncQueue: SyncQueueItem[] = [];
  private readonly statistics: SyncStatistics = {
    totalEntities: 0,
    syncedEntities: 0,
    pendingEntities: 0,
    failedEntities: 0,
    conflictEntities: 0,
    averageSyncTime: 0,
    totalBytesTransferred: 0,
    successRate: 0,
    entitiesByType: {},
    entitiesByStatus: {} as any,
    entitiesByPriority: {} as any,
  };

  constructor(private readonly configService: ConfigService) {
    this.initializeStatistics();
    this.startBackgroundCleanup();
  }

  private initializeStatistics(): void {
    Object.values(SyncStatus).forEach(status => {
      this.statistics.entitiesByStatus[status as SyncStatus] = 0;
    });

    Object.values(SyncPriority).forEach(priority => {
      this.statistics.entitiesByPriority[priority as SyncPriority] = 0;
    });
  }

  async getEntityState(entityType: string, entityId: string): Promise<SyncStateEntity | null> {
    const key = `${entityType}:${entityId}`;
    return this.entityStates.get(key) || null;
  }

  async updateEntityState(
    entityType: string,
    entityId: string,
    updates: Partial<SyncStateEntity>
  ): Promise<SyncStateEntity> {
    const key = `${entityType}:${entityId}`;
    let entityState = this.entityStates.get(key);

    if (!entityState) {
      entityState = {
        entityType,
        entityId,
        version: 0,
        lastSyncVersion: 0,
        lastSyncTime: new Date(0),
        syncStatus: SyncStatus.PENDING,
        syncDirection: SyncDirection.BIDIRECTIONAL,
        priority: SyncPriority.NORMAL,
        conflictCount: 0,
        retryCount: 0,
        maxRetries: this.configService.get<number>('SYNC_MAX_RETRIES', 3),
      };
    }

    entityState = { ...entityState, ...updates };
    this.entityStates.set(key, entityState);

    this.updateStatistics();
    this.logger.debug(`Updated entity state for ${entityType}:${entityId}`);

    return entityState;
  }

  async deleteEntityState(entityType: string, entityId: string): Promise<void> {
    const key = `${entityType}:${entityId}`;
    this.entityStates.delete(key);
    this.updateStatistics();
    this.logger.debug(`Deleted entity state for ${entityType}:${entityId}`);
  }

  async getLastSyncVersion(entityType: string, entityId: string): Promise<SyncStateEntity | null> {
    return await this.getEntityState(entityType, entityId);
  }

  async updateLastSyncVersion(
    entityType: string,
    entityId: string,
    version: number,
    checksum?: string
  ): Promise<void> {
    await this.updateEntityState(entityType, entityId, {
      lastSyncVersion: version,
      lastSyncTime: new Date(),
      syncStatus: SyncStatus.COMPLETED,
      checksum,
      retryCount: 0,
      nextRetryTime: undefined,
    });
  }

  async markEntityConflict(
    entityType: string,
    entityId: string,
    conflictCount: number = 1
  ): Promise<void> {
    const currentState = await this.getEntityState(entityType, entityId);
    
    await this.updateEntityState(entityType, entityId, {
      syncStatus: SyncStatus.FAILED,
      conflictCount: (currentState?.conflictCount || 0) + conflictCount,
      lastConflictTime: new Date(),
    });
  }

  async incrementRetryCount(entityType: string, entityId: string): Promise<void> {
    const currentState = await this.getEntityState(entityType, entityId);
    
    if (!currentState) {
      return;
    }

    const newRetryCount = currentState.retryCount + 1;
    const nextRetryTime = newRetryCount <= currentState.maxRetries
      ? new Date(Date.now() + Math.pow(2, newRetryCount) * 1000) // Exponential backoff
      : undefined;

    await this.updateEntityState(entityType, entityId, {
      retryCount: newRetryCount,
      nextRetryTime,
      syncStatus: newRetryCount > currentState.maxRetries ? SyncStatus.FAILED : SyncStatus.PENDING,
    });
  }

  async getEntitiesByStatus(status: SyncStatus): Promise<SyncStateEntity[]> {
    return Array.from(this.entityStates.values()).filter(entity => entity.syncStatus === status);
  }

  async getEntitiesByType(entityType: string): Promise<SyncStateEntity[]> {
    return Array.from(this.entityStates.values()).filter(entity => entity.entityType === entityType);
  }

  async getEntitiesByUser(userId: string): Promise<SyncStateEntity[]> {
    return Array.from(this.entityStates.values()).filter(entity => 
      entity.metadata?.userId === userId
    );
  }

  async getEntitiesNeedingRetry(): Promise<SyncStateEntity[]> {
    const now = new Date();
    return Array.from(this.entityStates.values()).filter(entity => 
      entity.syncStatus === SyncStatus.PENDING &&
      entity.retryCount < entity.maxRetries &&
      entity.nextRetryTime &&
      entity.nextRetryTime <= now
    );
  }

  async createSessionState(
    sessionId: string,
    userId: string,
    deviceId?: string,
    totalEntities: number = 0
  ): Promise<SyncSessionState> {
    const sessionState: SyncSessionState = {
      sessionId,
      userId,
      deviceId,
      startTime: new Date(),
      status: SyncStatus.PENDING,
      totalEntities,
      processedEntities: 0,
      failedEntities: 0,
      conflictEntities: 0,
      bytesTransferred: 0,
    };

    this.sessionStates.set(sessionId, sessionState);
    this.logger.log(`Created session state for ${sessionId}`);

    return sessionState;
  }

  async updateSessionState(
    sessionId: string,
    updates: Partial<SyncSessionState>
  ): Promise<SyncSessionState | null> {
    const sessionState = this.sessionStates.get(sessionId);
    
    if (!sessionState) {
      return null;
    }

    const updatedState = { ...sessionState, ...updates };
    this.sessionStates.set(sessionId, updatedState);

    this.logger.debug(`Updated session state for ${sessionId}`);
    return updatedState;
  }

  async getSessionState(sessionId: string): Promise<SyncSessionState | null> {
    return this.sessionStates.get(sessionId) || null;
  }

  async getUserSessions(userId: string): Promise<SyncSessionState[]> {
    return Array.from(this.sessionStates.values()).filter(session => session.userId === userId);
  }

  async deleteSessionState(sessionId: string): Promise<void> {
    this.sessionStates.delete(sessionId);
    this.logger.log(`Deleted session state for ${sessionId}`);
  }

  async addToSyncQueue(item: Omit<SyncQueueItem, 'id' | 'addedAt'>): Promise<string> {
    const queueItem: SyncQueueItem = {
      ...item,
      id: this.generateQueueItemId(),
      addedAt: new Date(),
    };

    this.syncQueue.push(queueItem);
    this.sortSyncQueue();

    this.logger.debug(`Added item to sync queue: ${queueItem.id}`);
    return queueItem.id;
  }

  async getNextQueueItem(): Promise<SyncQueueItem | null> {
    const now = new Date();
    
    for (const item of this.syncQueue) {
      if (item.scheduledAt && item.scheduledAt <= now) {
        return item;
      }
    }

    return this.syncQueue.length > 0 ? this.syncQueue[0] : null;
  }

  async removeQueueItem(itemId: string): Promise<void> {
    const index = this.syncQueue.findIndex(item => item.id === itemId);
    if (index !== -1) {
      this.syncQueue.splice(index, 1);
      this.logger.debug(`Removed queue item: ${itemId}`);
    }
  }

  async updateQueueItem(
    itemId: string,
    updates: Partial<SyncQueueItem>
  ): Promise<SyncQueueItem | null> {
    const index = this.syncQueue.findIndex(item => item.id === itemId);
    
    if (index === -1) {
      return null;
    }

    const updatedItem = { ...this.syncQueue[index], ...updates };
    this.syncQueue[index] = updatedItem;
    
    if (updates.priority || updates.scheduledAt) {
      this.sortSyncQueue();
    }

    return updatedItem;
  }

  private sortSyncQueue(): void {
    const priorityOrder = {
      [SyncPriority.CRITICAL]: 0,
      [SyncPriority.HIGH]: 1,
      [SyncPriority.NORMAL]: 2,
      [SyncPriority.LOW]: 3,
    };

    this.syncQueue.sort((a, b) => {
      if (a.scheduledAt && b.scheduledAt) {
        return a.scheduledAt.getTime() - b.scheduledAt.getTime();
      }
      
      if (a.scheduledAt) return -1;
      if (b.scheduledAt) return 1;

      const priorityDiff = priorityOrder[a.priority] - priorityOrder[b.priority];
      if (priorityDiff !== 0) return priorityDiff;

      return a.addedAt.getTime() - b.addedAt.getTime();
    });
  }

  async getQueueItems(userId?: string, entityType?: string): Promise<SyncQueueItem[]> {
    let items = [...this.syncQueue];

    if (userId) {
      items = items.filter(item => item.userId === userId);
    }

    if (entityType) {
      items = items.filter(item => item.entityType === entityType);
    }

    return items;
  }

  async getQueueSize(): Promise<number> {
    return this.syncQueue.length;
  }

  async getStatistics(): Promise<SyncStatistics> {
    return { ...this.statistics };
  }

  private updateStatistics(): void {
    const entities = Array.from(this.entityStates.values());

    this.statistics.totalEntities = entities.length;
    this.statistics.syncedEntities = entities.filter(e => e.syncStatus === SyncStatus.COMPLETED).length;
    this.statistics.pendingEntities = entities.filter(e => e.syncStatus === SyncStatus.PENDING).length;
    this.statistics.failedEntities = entities.filter(e => e.syncStatus === SyncStatus.FAILED).length;
    this.statistics.conflictEntities = entities.filter(e => e.conflictCount > 0).length;

    this.statistics.successRate = this.statistics.totalEntities > 0
      ? (this.statistics.syncedEntities / this.statistics.totalEntities) * 100
      : 0;

    this.statistics.entitiesByType = {};
    this.statistics.entitiesByStatus = {} as any;
    this.statistics.entitiesByPriority = {} as any;

    entities.forEach(entity => {
      this.statistics.entitiesByType[entity.entityType] = 
        (this.statistics.entitiesByType[entity.entityType] || 0) + 1;
      
      this.statistics.entitiesByStatus[entity.syncStatus] = 
        (this.statistics.entitiesByStatus[entity.syncStatus] || 0) + 1;
      
      this.statistics.entitiesByPriority[entity.priority] = 
        (this.statistics.entitiesByPriority[entity.priority] || 0) + 1;
    });

    const completedEntities = entities.filter(e => e.syncStatus === SyncStatus.COMPLETED);
    if (completedEntities.length > 0) {
      const totalSyncTime = completedEntities.reduce((sum, entity) => {
        const syncTime = entity.lastSyncTime.getTime() - entity.lastSyncTime.getTime();
        return sum + syncTime;
      }, 0);
      this.statistics.averageSyncTime = totalSyncTime / completedEntities.length;
    }
  }

  async resetStatistics(): Promise<void> {
    this.statistics.totalEntities = 0;
    this.statistics.syncedEntities = 0;
    this.statistics.pendingEntities = 0;
    this.statistics.failedEntities = 0;
    this.statistics.conflictEntities = 0;
    this.statistics.averageSyncTime = 0;
    this.statistics.totalBytesTransferred = 0;
    this.statistics.successRate = 0;
    this.statistics.lastSyncTime = undefined;
    this.statistics.entitiesByType = {};
    this.statistics.entitiesByStatus = {} as any;
    this.statistics.entitiesByPriority = {} as any;

    this.initializeStatistics();
    this.logger.log('Reset sync statistics');
  }

  async cleanupOldStates(maxAge: number = 7 * 24 * 60 * 60 * 1000): Promise<void> {
    const now = Date.now();
    const cutoffTime = now - maxAge;

    let cleanedEntities = 0;
    let cleanedSessions = 0;
    let cleanedQueueItems = 0;

    for (const [key, entity] of this.entityStates) {
      if (entity.lastSyncTime.getTime() < cutoffTime && entity.syncStatus === SyncStatus.COMPLETED) {
        this.entityStates.delete(key);
        cleanedEntities++;
      }
    }

    for (const [sessionId, session] of this.sessionStates) {
      const sessionEndTime = session.endTime?.getTime() || session.startTime.getTime();
      if (sessionEndTime < cutoffTime) {
        this.sessionStates.delete(sessionId);
        cleanedSessions++;
      }
    }

    const queueItemsToRemove = this.syncQueue.filter(item => 
      item.addedAt.getTime() < cutoffTime && item.attempts >= item.maxAttempts
    );

    queueItemsToRemove.forEach(item => {
      const index = this.syncQueue.indexOf(item);
      if (index !== -1) {
        this.syncQueue.splice(index, 1);
        cleanedQueueItems++;
      }
    });

    this.updateStatistics();

    this.logger.log(`Cleanup completed: ${cleanedEntities} entities, ${cleanedSessions} sessions, ${cleanedQueueItems} queue items`);
  }

  private startBackgroundCleanup(): void {
    const cleanupInterval = this.configService.get<number>('SYNC_CLEANUP_INTERVAL', 60 * 60 * 1000); // 1 hour

    setInterval(async () => {
      try {
        await this.cleanupOldStates();
      } catch (error) {
        this.logger.error('Background cleanup failed:', error);
      }
    }, cleanupInterval);
  }

  async exportState(): Promise<{
    entities: SyncStateEntity[];
    sessions: SyncSessionState[];
    queue: SyncQueueItem[];
    statistics: SyncStatistics;
  }> {
    return {
      entities: Array.from(this.entityStates.values()),
      sessions: Array.from(this.sessionStates.values()),
      queue: [...this.syncQueue],
      statistics: await this.getStatistics(),
    };
  }

  async importState(state: {
    entities: SyncStateEntity[];
    sessions: SyncSessionState[];
    queue: SyncQueueItem[];
  }): Promise<void> {
    this.entityStates.clear();
    this.sessionStates.clear();
    this.syncQueue.length = 0;

    state.entities.forEach(entity => {
      const key = `${entity.entityType}:${entity.entityId}`;
      this.entityStates.set(key, entity);
    });

    state.sessions.forEach(session => {
      this.sessionStates.set(session.sessionId, session);
    });

    this.syncQueue.push(...state.queue);
    this.sortSyncQueue();

    this.updateStatistics();
    this.logger.log('Imported sync state');
  }

  async getHealthStatus(): Promise<{
    status: 'healthy' | 'degraded' | 'unhealthy';
    issues: string[];
    metrics: {
      queueSize: number;
      failedEntities: number;
      averageRetryCount: number;
      oldestPendingAge: number;
    };
  }> {
    const issues: string[] = [];
    const queueSize = await this.getQueueSize();
    const failedEntities = (await this.getEntitiesByStatus(SyncStatus.FAILED)).length;
    
    const entities = Array.from(this.entityStates.values());
    const averageRetryCount = entities.length > 0
      ? entities.reduce((sum, e) => sum + e.retryCount, 0) / entities.length
      : 0;

    const pendingEntities = await this.getEntitiesByStatus(SyncStatus.PENDING);
    const oldestPendingAge = pendingEntities.length > 0
      ? Date.now() - Math.min(...pendingEntities.map(e => e.lastSyncTime.getTime()))
      : 0;

    if (queueSize > 1000) {
      issues.push(`Large sync queue: ${queueSize} items`);
    }

    if (failedEntities > entities.length * 0.1) {
      issues.push(`High failure rate: ${failedEntities} failed entities`);
    }

    if (averageRetryCount > 2) {
      issues.push(`High average retry count: ${averageRetryCount.toFixed(2)}`);
    }

    if (oldestPendingAge > 24 * 60 * 60 * 1000) {
      issues.push(`Stale pending items: ${Math.floor(oldestPendingAge / (60 * 60 * 1000))} hours old`);
    }

    let status: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
    if (issues.length > 0) {
      status = issues.length > 3 ? 'unhealthy' : 'degraded';
    }

    return {
      status,
      issues,
      metrics: {
        queueSize,
        failedEntities,
        averageRetryCount,
        oldestPendingAge,
      },
    };
  }

  private generateQueueItemId(): string {
    return `queue_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  async getEntityHistory(entityType: string, entityId: string): Promise<{
    currentState: SyncStateEntity | null;
    recentSessions: SyncSessionState[];
    queueHistory: SyncQueueItem[];
  }> {
    const currentState = await this.getEntityState(entityType, entityId);
    const recentSessions = Array.from(this.sessionStates.values())
      .filter(session => 
        session.metadata?.entityType === entityType && 
        session.metadata?.entityId === entityId
      )
      .slice(-10);

    const queueHistory = this.syncQueue
      .filter(item => item.entityType === entityType && item.entityId === entityId)
      .slice(-20);

    return {
      currentState,
      recentSessions,
      queueHistory,
    };
  }
}
