import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export enum ConflictResolutionStrategy {
  LAST_WRITE_WINS = 'last_write_wins',
  FIRST_WRITE_WINS = 'first_write_wins',
  MERGE = 'merge',
  MANUAL = 'manual',
  SERVER_WINS = 'server_wins',
  CLIENT_WINS = 'client_wins',
  TIMESTAMP_BASED = 'timestamp_based',
  USER_PREFERENCE = 'user_preference',
}

export interface Conflict {
  id: string;
  entityType: string;
  entityId: string;
  clientData: any;
  serverData: any;
  clientVersion: number;
  serverVersion: number;
  conflictType: ConflictType;
  timestamp: Date;
  userId?: string;
  deviceId?: string;
}

export enum ConflictType {
  VERSION_MISMATCH = 'version_mismatch',
  DATA_CONFLICT = 'data_conflict',
  DELETED_MODIFIED = 'deleted_modified',
  MODIFIED_DELETED = 'modified_deleted',
  CONCURRENT_MODIFICATION = 'concurrent_modification',
}

export interface ConflictResolution {
  strategy: ConflictResolutionStrategy;
  resolvedData: any;
  requiresUserIntervention: boolean;
  resolutionTime: Date;
  resolvedBy?: string;
  metadata?: Record<string, any>;
}

export interface MergeStrategy {
  name: string;
  description: string;
  canResolve: (conflict: Conflict) => boolean;
  resolve: (conflict: Conflict) => Promise<any>;
}

export interface ConflictMetrics {
  totalConflicts: number;
  resolvedConflicts: number;
  pendingConflicts: number;
  conflictsByType: Record<ConflictType, number>;
  conflictsByStrategy: Record<ConflictResolutionStrategy, number>;
  averageResolutionTime: number;
  userInterventionRequired: number;
}

@Injectable()
export class ConflictResolver {
  private readonly logger = new Logger(ConflictResolver.name);
  private readonly mergeStrategies: Map<string, MergeStrategy> = new Map();
  private readonly conflictHistory: Map<string, Conflict[]> = new Map();
  private readonly resolutionHistory: Map<string, ConflictResolution[]> = new Map();

  constructor(private readonly configService: ConfigService) {
    this.initializeMergeStrategies();
  }

  private initializeMergeStrategies(): void {
    this.mergeStrategies.set('object_merge', {
      name: 'Object Merge',
      description: 'Merges object properties recursively',
      canResolve: (conflict) => this.isObjectData(conflict.clientData) && this.isObjectData(conflict.serverData),
      resolve: async (conflict) => this.mergeObjects(conflict.clientData, conflict.serverData),
    });

    this.mergeStrategies.set('array_merge', {
      name: 'Array Merge',
      description: 'Merges arrays by concatenation or deduplication',
      canResolve: (conflict) => Array.isArray(conflict.clientData) && Array.isArray(conflict.serverData),
      resolve: async (conflict) => this.mergeArrays(conflict.clientData, conflict.serverData),
    });

    this.mergeStrategies.set('text_merge', {
      name: 'Text Merge',
      description: 'Attempts to merge text changes using diff algorithms',
      canResolve: (conflict) => typeof conflict.clientData === 'string' && typeof conflict.serverData === 'string',
      resolve: async (conflict) => this.mergeText(conflict.clientData, conflict.serverData),
    });

    this.mergeStrategies.set('numeric_merge', {
      name: 'Numeric Merge',
      description: 'Resolves numeric conflicts using mathematical operations',
      canResolve: (conflict) => typeof conflict.clientData === 'number' && typeof conflict.serverData === 'number',
      resolve: async (conflict) => this.mergeNumbers(conflict.clientData, conflict.serverData),
    });

    this.mergeStrategies.set('boolean_merge', {
      name: 'Boolean Merge',
      description: 'Resolves boolean conflicts using logical operations',
      canResolve: (conflict) => typeof conflict.clientData === 'boolean' && typeof conflict.serverData === 'boolean',
      resolve: async (conflict) => this.mergeBooleans(conflict.clientData, conflict.serverData),
    });
  }

  async resolve(
    clientData: any,
    serverData: any,
    strategy: ConflictResolutionStrategy,
    conflict?: Conflict
  ): Promise<any> {
    const startTime = Date.now();

    try {
      let resolvedData: any;

      switch (strategy) {
        case ConflictResolutionStrategy.LAST_WRITE_WINS:
          resolvedData = await this.resolveLastWriteWins(clientData, serverData, conflict);
          break;
        case ConflictResolutionStrategy.FIRST_WRITE_WINS:
          resolvedData = await this.resolveFirstWriteWins(clientData, serverData, conflict);
          break;
        case ConflictResolutionStrategy.MERGE:
          resolvedData = await this.resolveWithMerge(clientData, serverData, conflict);
          break;
        case ConflictResolutionStrategy.SERVER_WINS:
          resolvedData = serverData;
          break;
        case ConflictResolutionStrategy.CLIENT_WINS:
          resolvedData = clientData;
          break;
        case ConflictResolutionStrategy.TIMESTAMP_BASED:
          resolvedData = await this.resolveTimestampBased(clientData, serverData, conflict);
          break;
        case ConflictResolutionStrategy.USER_PREFERENCE:
          resolvedData = await this.resolveUserPreference(clientData, serverData, conflict);
          break;
        case ConflictResolutionStrategy.MANUAL:
        default:
          throw new Error(`Manual resolution required for strategy: ${strategy}`);
      }

      const resolutionTime = Date.now() - startTime;
      
      if (conflict) {
        await this.recordResolution(conflict, strategy, resolvedData, resolutionTime);
      }

      this.logger.debug(`Resolved conflict using ${strategy} strategy in ${resolutionTime}ms`);
      return resolvedData;
    } catch (error) {
      this.logger.error(`Conflict resolution failed for strategy ${strategy}:`, error);
      throw error;
    }
  }

  private async resolveLastWriteWins(
    clientData: any,
    serverData: any,
    conflict?: Conflict
  ): Promise<any> {
    if (!conflict) {
      return clientData;
    }

    const clientTimestamp = conflict.timestamp;
    const serverTimestamp = new Date(conflict.serverData?.lastModified || conflict.timestamp);

    return clientTimestamp > serverTimestamp ? clientData : serverData;
  }

  private async resolveFirstWriteWins(
    clientData: any,
    serverData: any,
    conflict?: Conflict
  ): Promise<any> {
    if (!conflict) {
      return serverData;
    }

    const clientTimestamp = conflict.timestamp;
    const serverTimestamp = new Date(conflict.serverData?.lastModified || conflict.timestamp);

    return clientTimestamp <= serverTimestamp ? clientData : serverData;
  }

  private async resolveWithMerge(
    clientData: any,
    serverData: any,
    conflict?: Conflict
  ): Promise<any> {
    for (const [name, strategy] of this.mergeStrategies) {
      if (strategy.canResolve(conflict || { clientData, serverData } as Conflict)) {
        try {
          return await strategy.resolve(conflict || { clientData, serverData } as Conflict);
        } catch (error) {
          this.logger.warn(`Merge strategy ${name} failed:`, error);
          continue;
        }
      }
    }

    throw new Error('No suitable merge strategy found');
  }

  private async resolveTimestampBased(
    clientData: any,
    serverData: any,
    conflict?: Conflict
  ): Promise<any> {
    if (!conflict || !conflict.clientData?.timestamp || !conflict.serverData?.timestamp) {
      return await this.resolveLastWriteWins(clientData, serverData, conflict);
    }

    const clientTimestamp = new Date(conflict.clientData.timestamp);
    const serverTimestamp = new Date(conflict.serverData.timestamp);

    return clientTimestamp > serverTimestamp ? clientData : serverData;
  }

  private async resolveUserPreference(
    clientData: any,
    serverData: any,
    conflict?: Conflict
  ): Promise<any> {
    const userPreference = this.configService.get<string>('CONFLICT_USER_PREFERENCE', 'client');
    
    switch (userPreference) {
      case 'client':
        return clientData;
      case 'server':
        return serverData;
      case 'merge':
        return await this.resolveWithMerge(clientData, serverData, conflict);
      default:
        return clientData;
    }
  }

  private async mergeObjects(clientData: any, serverData: any): Promise<any> {
    const merged = { ...serverData };

    for (const [key, value] of Object.entries(clientData)) {
      if (!(key in serverData)) {
        merged[key] = value;
      } else if (this.isObjectData(value) && this.isObjectData(serverData[key])) {
        merged[key] = await this.mergeObjects(value, serverData[key]);
      } else if (Array.isArray(value) && Array.isArray(serverData[key])) {
        merged[key] = await this.mergeArrays(value, serverData[key]);
      } else {
        merged[key] = value;
      }
    }

    return merged;
  }

  private async mergeArrays(clientArray: any[], serverArray: any[]): Promise<any[]> {
    const merged = [...serverArray];
    
    for (const item of clientArray) {
      if (!merged.includes(item)) {
        merged.push(item);
      }
    }

    return merged;
  }

  private async mergeText(clientText: string, serverText: string): Promise<string> {
    const clientLines = clientText.split('\n');
    const serverLines = serverText.split('\n');
    
    const merged: string[] = [];
    const maxLength = Math.max(clientLines.length, serverLines.length);

    for (let i = 0; i < maxLength; i++) {
      const clientLine = clientLines[i];
      const serverLine = serverLines[i];

      if (clientLine && !serverLine) {
        merged.push(clientLine);
      } else if (!clientLine && serverLine) {
        merged.push(serverLine);
      } else if (clientLine && serverLine) {
        if (clientLine.trim() !== serverLine.trim()) {
          merged.push(clientLine);
          merged.push(`// CONFLICT: Server version: ${serverLine}`);
        } else {
          merged.push(clientLine);
        }
      }
    }

    return merged.join('\n');
  }

  private async mergeNumbers(clientNumber: number, serverNumber: number): Promise<number> {
    const operation = this.configService.get<string>('NUMERIC_MERGE_STRATEGY', 'average');
    
    switch (operation) {
      case 'sum':
        return clientNumber + serverNumber;
      case 'max':
        return Math.max(clientNumber, serverNumber);
      case 'min':
        return Math.min(clientNumber, serverNumber);
      case 'average':
      default:
        return (clientNumber + serverNumber) / 2;
    }
  }

  private async mergeBooleans(clientBoolean: boolean, serverBoolean: boolean): Promise<boolean> {
    const operation = this.configService.get<string>('BOOLEAN_MERGE_STRATEGY', 'or');
    
    switch (operation) {
      case 'and':
        return clientBoolean && serverBoolean;
      case 'or':
      default:
        return clientBoolean || serverBoolean;
    }
  }

  private isObjectData(data: any): boolean {
    return data && typeof data === 'object' && !Array.isArray(data);
  }

  async detectConflicts(
    clientData: any,
    serverData: any,
    entityType: string,
    entityId: string,
    clientVersion: number,
    serverVersion: number
  ): Promise<Conflict[]> {
    const conflicts: Conflict[] = [];

    if (clientVersion !== serverVersion) {
      conflicts.push({
        id: this.generateConflictId(),
        entityType,
        entityId,
        clientData,
        serverData,
        clientVersion,
        serverVersion,
        conflictType: ConflictType.VERSION_MISMATCH,
        timestamp: new Date(),
      });
    }

    if (this.hasDataConflict(clientData, serverData)) {
      conflicts.push({
        id: this.generateConflictId(),
        entityType,
        entityId,
        clientData,
        serverData,
        clientVersion,
        serverVersion,
        conflictType: ConflictType.DATA_CONFLICT,
        timestamp: new Date(),
      });
    }

    if (this.isDeletedModifiedConflict(clientData, serverData)) {
      conflicts.push({
        id: this.generateConflictId(),
        entityType,
        entityId,
        clientData,
        serverData,
        clientVersion,
        serverVersion,
        conflictType: ConflictType.DELETED_MODIFIED,
        timestamp: new Date(),
      });
    }

    return conflicts;
  }

  private hasDataConflict(clientData: any, serverData: any): boolean {
    if (clientData === serverData) {
      return false;
    }

    if (this.isObjectData(clientData) && this.isObjectData(serverData)) {
      return !this.objectsEqual(clientData, serverData);
    }

    if (Array.isArray(clientData) && Array.isArray(serverData)) {
      return !this.arraysEqual(clientData, serverData);
    }

    return true;
  }

  private objectsEqual(obj1: any, obj2: any): boolean {
    const keys1 = Object.keys(obj1);
    const keys2 = Object.keys(obj2);

    if (keys1.length !== keys2.length) {
      return false;
    }

    for (const key of keys1) {
      if (!keys2.includes(key)) {
        return false;
      }

      const val1 = obj1[key];
      const val2 = obj2[key];

      if (this.isObjectData(val1) && this.isObjectData(val2)) {
        if (!this.objectsEqual(val1, val2)) {
          return false;
        }
      } else if (Array.isArray(val1) && Array.isArray(val2)) {
        if (!this.arraysEqual(val1, val2)) {
          return false;
        }
      } else if (val1 !== val2) {
        return false;
      }
    }

    return true;
  }

  private arraysEqual(arr1: any[], arr2: any[]): boolean {
    if (arr1.length !== arr2.length) {
      return false;
    }

    for (let i = 0; i < arr1.length; i++) {
      if (arr1[i] !== arr2[i]) {
        return false;
      }
    }

    return true;
  }

  private isDeletedModifiedConflict(clientData: any, serverData: any): boolean {
    const clientDeleted = clientData === null || clientData === undefined || clientData.deleted === true;
    const serverDeleted = serverData === null || serverData === undefined || serverData.deleted === true;

    return (clientDeleted && !serverDeleted) || (!clientDeleted && serverDeleted);
  }

  async manualResolve(
    conflictId: string,
    resolvedData: any,
    resolvedBy: string
  ): Promise<ConflictResolution> {
    const conflict = await this.getConflict(conflictId);
    if (!conflict) {
      throw new Error(`Conflict ${conflictId} not found`);
    }

    const resolution: ConflictResolution = {
      strategy: ConflictResolutionStrategy.MANUAL,
      resolvedData,
      requiresUserIntervention: true,
      resolutionTime: new Date(),
      resolvedBy,
    };

    await this.recordResolution(conflict, ConflictResolutionStrategy.MANUAL, resolvedData, 0, resolvedBy);
    
    this.logger.log(`Manually resolved conflict ${conflictId} by ${resolvedBy}`);
    return resolution;
  }

  async getConflict(conflictId: string): Promise<Conflict | null> {
    for (const conflicts of this.conflictHistory.values()) {
      const conflict = conflicts.find(c => c.id === conflictId);
      if (conflict) {
        return conflict;
      }
    }
    return null;
  }

  async getEntityConflicts(entityType: string, entityId: string): Promise<Conflict[]> {
    const key = `${entityType}:${entityId}`;
    return this.conflictHistory.get(key) || [];
  }

  async getUserConflicts(userId: string): Promise<Conflict[]> {
    const userConflicts: Conflict[] = [];
    
    for (const conflicts of this.conflictHistory.values()) {
      userConflicts.push(...conflicts.filter(c => c.userId === userId));
    }

    return userConflicts;
  }

  private async recordResolution(
    conflict: Conflict,
    strategy: ConflictResolutionStrategy,
    resolvedData: any,
    resolutionTime: number,
    resolvedBy?: string
  ): Promise<void> {
    const resolution: ConflictResolution = {
      strategy,
      resolvedData,
      requiresUserIntervention: strategy === ConflictResolutionStrategy.MANUAL,
      resolutionTime: new Date(),
      resolvedBy,
      metadata: {
        resolutionTimeMs: resolutionTime,
      },
    };

    const key = `${conflict.entityType}:${conflict.entityId}`;
    
    if (!this.resolutionHistory.has(key)) {
      this.resolutionHistory.set(key, []);
    }

    this.resolutionHistory.get(key)!.push(resolution);
  }

  async getConflictMetrics(entityType?: string, entityId?: string): Promise<ConflictMetrics> {
    let conflicts: Conflict[] = [];
    let resolutions: ConflictResolution[] = [];

    if (entityType && entityId) {
      const key = `${entityType}:${entityId}`;
      conflicts = this.conflictHistory.get(key) || [];
      resolutions = this.resolutionHistory.get(key) || [];
    } else {
      for (const conflictsArray of this.conflictHistory.values()) {
        conflicts.push(...conflictsArray);
      }
      for (const resolutionsArray of this.resolutionHistory.values()) {
        resolutions.push(...resolutionsArray);
      }
    }

    const totalConflicts = conflicts.length;
    const resolvedConflicts = resolutions.length;
    const pendingConflicts = totalConflicts - resolvedConflicts;

    const conflictsByType: Record<ConflictType, number> = {} as any;
    const conflictsByStrategy: Record<ConflictResolutionStrategy, number> = {} as any;

    conflicts.forEach(conflict => {
      conflictsByType[conflict.conflictType] = (conflictsByType[conflict.conflictType] || 0) + 1;
    });

    resolutions.forEach(resolution => {
      conflictsByStrategy[resolution.strategy] = (conflictsByStrategy[resolution.strategy] || 0) + 1;
    });

    const totalResolutionTime = resolutions.reduce((sum, r) => {
      return sum + (r.metadata?.resolutionTimeMs || 0);
    }, 0);

    const averageResolutionTime = resolvedConflicts > 0 ? totalResolutionTime / resolvedConflicts : 0;

    const userInterventionRequired = resolutions.filter(r => r.requiresUserIntervention).length;

    return {
      totalConflicts,
      resolvedConflicts,
      pendingConflicts,
      conflictsByType,
      conflictsByStrategy,
      averageResolutionTime,
      userInterventionRequired,
    };
  }

  async suggestResolutionStrategy(conflict: Conflict): Promise<ConflictResolutionStrategy> {
    if (conflict.conflictType === ConflictType.DELETED_MODIFIED) {
      return ConflictResolutionStrategy.MANUAL;
    }

    if (conflict.conflictType === ConflictType.VERSION_MISMATCH) {
      return ConflictResolutionStrategy.LAST_WRITE_WINS;
    }

    for (const [name, strategy] of this.mergeStrategies) {
      if (strategy.canResolve(conflict)) {
        return ConflictResolutionStrategy.MERGE;
      }
    }

    return ConflictResolutionStrategy.LAST_WRITE_WINS;
  }

  async autoResolve(conflict: Conflict): Promise<ConflictResolution> {
    const suggestedStrategy = await this.suggestResolutionStrategy(conflict);
    
    try {
      const resolvedData = await this.resolve(conflict.clientData, conflict.serverData, suggestedStrategy, conflict);
      
      return {
        strategy: suggestedStrategy,
        resolvedData,
        requiresUserIntervention: false,
        resolutionTime: new Date(),
      };
    } catch (error) {
      this.logger.warn(`Auto-resolution failed for conflict ${conflict.id}, falling back to manual`);
      
      return {
        strategy: ConflictResolutionStrategy.MANUAL,
        resolvedData: conflict.clientData,
        requiresUserIntervention: true,
        resolutionTime: new Date(),
      };
    }
  }

  private generateConflictId(): string {
    return `conflict_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  getSupportedStrategies(): ConflictResolutionStrategy[] {
    return Object.values(ConflictResolutionStrategy);
  }

  getMergeStrategies(): MergeStrategy[] {
    return Array.from(this.mergeStrategies.values());
  }

  async addCustomMergeStrategy(strategy: MergeStrategy): Promise<void> {
    this.mergeStrategies.set(strategy.name, strategy);
    this.logger.log(`Added custom merge strategy: ${strategy.name}`);
  }

  async removeMergeStrategy(name: string): Promise<void> {
    this.mergeStrategies.delete(name);
    this.logger.log(`Removed merge strategy: ${name}`);
  }
}
