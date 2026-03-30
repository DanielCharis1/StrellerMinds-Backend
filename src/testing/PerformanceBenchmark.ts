import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';

export enum BenchmarkType {
  LOAD = 'load',
  STRESS = 'stress',
  SPIKE = 'spike',
  ENDURANCE = 'endurance',
  VOLUME = 'volume',
  SCALABILITY = 'scalability',
}

export enum BenchmarkStatus {
  PENDING = 'pending',
  RUNNING = 'running',
  COMPLETED = 'completed',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
}

export interface BenchmarkScenario {
  id: string;
  name: string;
  description: string;
  type: BenchmarkType;
  target: BenchmarkTarget;
  loadProfile: LoadProfile;
  duration: number;
  rampUp: number;
  rampDown: number;
  thinkTime: number;
  thresholds: PerformanceThreshold[];
  metadata: {
    createdAt: Date;
    tags: string[];
    environment: string;
  };
}

export interface BenchmarkTarget {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  headers?: Record<string, string>;
  body?: any;
  authentication?: BenchmarkAuthentication;
  timeout: number;
}

export interface BenchmarkAuthentication {
  type: 'bearer' | 'basic' | 'api_key';
  token?: string;
  username?: string;
  password?: string;
  apiKey?: string;
  scheme?: string;
}

export interface LoadProfile {
  concurrentUsers: number;
  requestsPerSecond: number;
  totalRequests?: number;
  payloadSize?: number;
  distribution?: 'uniform' | 'normal' | 'exponential';
}

export interface PerformanceThreshold {
  metric: 'response_time' | 'throughput' | 'error_rate' | 'cpu_usage' | 'memory_usage';
  operator: 'less_than' | 'greater_than' | 'equals' | 'between';
  value: number | [number, number];
  unit: string;
  description: string;
  severity: 'info' | 'warning' | 'error' | 'critical';
}

export interface BenchmarkResult {
  id: string;
  scenarioId: string;
  status: BenchmarkStatus;
  startTime: Date;
  endTime?: Date;
  duration: number;
  metrics: BenchmarkMetrics;
  violations: ThresholdViolation[];
  samples: BenchmarkSample[];
  summary: BenchmarkSummary;
  metadata: {
    environment: string;
    executedBy: string;
    version: string;
  };
}

export interface BenchmarkMetrics {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  averageResponseTime: number;
  minResponseTime: number;
  maxResponseTime: number;
  p50ResponseTime: number;
  p90ResponseTime: number;
  p95ResponseTime: number;
  p99ResponseTime: number;
  throughput: number;
  errorRate: number;
  cpuUsage: number;
  memoryUsage: number;
  networkIn: number;
  networkOut: number;
}

export interface BenchmarkSample {
  timestamp: Date;
  responseTime: number;
  status: number;
  success: boolean;
  error?: string;
  size: number;
  cpuUsage?: number;
  memoryUsage?: number;
}

export interface ThresholdViolation {
  threshold: PerformanceThreshold;
  actualValue: number;
  timestamp: Date;
  severity: 'info' | 'warning' | 'error' | 'critical';
}

export interface BenchmarkSummary {
  overallScore: number;
  performanceGrade: 'A' | 'B' | 'C' | 'D' | 'F';
  keyFindings: string[];
  recommendations: string[];
  passedThresholds: number;
  failedThresholds: number;
  totalThresholds: number;
}

export interface BenchmarkComparison {
  baseline: BenchmarkResult;
  current: BenchmarkResult;
  improvements: MetricImprovement[];
  regressions: MetricRegression[];
  summary: ComparisonSummary;
}

export interface MetricImprovement {
  metric: string;
  baselineValue: number;
  currentValue: number;
  improvementPercentage: number;
  significance: 'minor' | 'moderate' | 'major';
}

export interface MetricRegression {
  metric: string;
  baselineValue: number;
  currentValue: number;
  regressionPercentage: number;
  severity: 'low' | 'medium' | 'high' | 'critical';
}

export interface ComparisonSummary {
  overallChange: 'improved' | 'degraded' | 'stable';
  scoreChange: number;
  significantChanges: number;
  recommendation: string;
}

@Injectable()
export class PerformanceBenchmark {
  private readonly logger = new Logger(PerformanceBenchmark.name);
  private readonly scenarios: Map<string, BenchmarkScenario> = new Map();
  private readonly results: Map<string, BenchmarkResult> = new Map();
  private readonly activeBenchmarks: Map<string, any> = new Map();

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {}

  async createScenario(scenario: Omit<BenchmarkScenario, 'id' | 'metadata'>): Promise<string> {
    const benchmarkScenario: BenchmarkScenario = {
      ...scenario,
      id: this.generateScenarioId(),
      metadata: {
        createdAt: new Date(),
        tags: scenario.tags || [],
        environment: this.configService.get<string>('NODE_ENV', 'test'),
      },
    };

    this.scenarios.set(benchmarkScenario.id, benchmarkScenario);
    this.logger.log(`Created benchmark scenario: ${benchmarkScenario.name} (${benchmarkScenario.id})`);
    
    return benchmarkScenario.id;
  }

  async getScenario(scenarioId: string): Promise<BenchmarkScenario | null> {
    return this.scenarios.get(scenarioId) || null;
  }

  async getAllScenarios(): Promise<BenchmarkScenario[]> {
    return Array.from(this.scenarios.values());
  }

  async updateScenario(
    scenarioId: string,
    updates: Partial<BenchmarkScenario>
  ): Promise<BenchmarkScenario | null> {
    const scenario = this.scenarios.get(scenarioId);
    if (!scenario) {
      return null;
    }

    const updatedScenario = { ...scenario, ...updates };
    this.scenarios.set(scenarioId, updatedScenario);
    
    this.logger.log(`Updated benchmark scenario: ${scenarioId}`);
    return updatedScenario;
  }

  async deleteScenario(scenarioId: string): Promise<void> {
    this.scenarios.delete(scenarioId);
    this.logger.log(`Deleted benchmark scenario: ${scenarioId}`);
  }

  async executeBenchmark(
    scenarioId: string,
    environment: string = this.configService.get<string>('NODE_ENV', 'test')
  ): Promise<string> {
    const scenario = this.scenarios.get(scenarioId);
    if (!scenario) {
      throw new Error(`Benchmark scenario ${scenarioId} not found`);
    }

    const resultId = this.generateResultId();
    const startTime = new Date();

    const result: BenchmarkResult = {
      id: resultId,
      scenarioId,
      status: BenchmarkStatus.RUNNING,
      startTime,
      duration: 0,
      metrics: this.initializeMetrics(),
      violations: [],
      samples: [],
      summary: this.initializeSummary(),
      metadata: {
        environment,
        executedBy: 'system',
        version: '1.0.0',
      },
    };

    this.results.set(resultId, result);

    // Execute benchmark asynchronously
    this.executeBenchmarkAsync(scenario, result).catch(error => {
      this.logger.error(`Benchmark execution failed for ${scenarioId}:`, error);
      result.status = BenchmarkStatus.FAILED;
      result.endTime = new Date();
      result.duration = result.endTime.getTime() - startTime.getTime();
    });

    return resultId;
  }

  private async executeBenchmarkAsync(scenario: BenchmarkScenario, result: BenchmarkResult): Promise<void> {
    try {
      this.logger.log(`Starting benchmark execution for scenario: ${scenario.name}`);

      const startTime = Date.now();
      const samples: BenchmarkSample[] = [];
      let totalRequests = 0;
      let successfulRequests = 0;
      let failedRequests = 0;

      // Execute based on benchmark type
      switch (scenario.type) {
        case BenchmarkType.LOAD:
          await this.executeLoadTest(scenario, result);
          break;
        case BenchmarkType.STRESS:
          await this.executeStressTest(scenario, result);
          break;
        case BenchmarkType.SPIKE:
          await this.executeSpikeTest(scenario, result);
          break;
        case BenchmarkType.ENDURANCE:
          await this.executeEnduranceTest(scenario, result);
          break;
        case BenchmarkType.VOLUME:
          await this.executeVolumeTest(scenario, result);
          break;
        case BenchmarkType.SCALABILITY:
          await this.executeScalabilityTest(scenario, result);
          break;
      }

      // Calculate final metrics
      this.calculateFinalMetrics(result);
      
      // Check thresholds
      await this.checkThresholds(scenario, result);

      // Generate summary
      result.summary = this.generateSummary(result);

      result.status = BenchmarkStatus.COMPLETED;
      result.endTime = new Date();
      result.duration = result.endTime.getTime() - startTime;

      this.logger.log(`Completed benchmark execution for scenario: ${scenario.name}`);
    } catch (error) {
      result.status = BenchmarkStatus.FAILED;
      result.endTime = new Date();
      result.duration = Date.now() - result.startTime.getTime();
      throw error;
    }
  }

  private async executeLoadTest(scenario: BenchmarkScenario, result: BenchmarkResult): Promise<void> {
    const { target, loadProfile, duration, rampUp } = scenario;
    const startTime = Date.now();
    const endTime = startTime + duration;

    // Ramp up phase
    await this.rampUpUsers(loadProfile.concurrentUsers, rampUp, target, result);

    // Sustained load phase
    while (Date.now() < endTime) {
      await this.executeConcurrentRequests(loadProfile.concurrentUsers, target, result);
      await this.sleep(1000); // 1 second intervals
    }
  }

  private async executeStressTest(scenario: BenchmarkScenario, result: BenchmarkResult): Promise<void> {
    const { target, loadProfile, duration } = scenario;
    const startTime = Date.now();
    const endTime = startTime + duration;

    // Gradually increase load until system breaks or duration ends
    let currentUsers = loadProfile.concurrentUsers;
    
    while (Date.now() < endTime) {
      await this.executeConcurrentRequests(currentUsers, target, result);
      
      // Increase load
      currentUsers = Math.floor(currentUsers * 1.2);
      
      await this.sleep(5000); // 5 second intervals
    }
  }

  private async executeSpikeTest(scenario: BenchmarkScenario, result: BenchmarkResult): Promise<void> {
    const { target, loadProfile, duration } = scenario;
    const spikeUsers = loadProfile.concurrentUsers * 5; // 5x spike
    const normalUsers = loadProfile.concurrentUsers;
    
    // Normal load
    await this.executeConcurrentRequests(normalUsers, target, result);
    await this.sleep(10000);

    // Spike
    await this.executeConcurrentRequests(spikeUsers, target, result);
    await this.sleep(10000);

    // Back to normal
    await this.executeConcurrentRequests(normalUsers, target, result);
  }

  private async executeEnduranceTest(scenario: BenchmarkScenario, result: BenchmarkResult): Promise<void> {
    const { target, loadProfile, duration } = scenario;
    const startTime = Date.now();
    const endTime = startTime + duration;

    // Long-running sustained load
    while (Date.now() < endTime) {
      await this.executeConcurrentRequests(loadProfile.concurrentUsers, target, result);
      await this.sleep(10000); // 10 second intervals
    }
  }

  private async executeVolumeTest(scenario: BenchmarkScenario, result: BenchmarkResult): Promise<void> {
    const { target, loadProfile } = scenario;
    const totalRequests = loadProfile.totalRequests || 10000;
    const batchSize = Math.min(loadProfile.concurrentUsers, 100);

    let processedRequests = 0;
    
    while (processedRequests < totalRequests) {
      const currentBatchSize = Math.min(batchSize, totalRequests - processedRequests);
      await this.executeConcurrentRequests(currentBatchSize, target, result);
      processedRequests += currentBatchSize;
    }
  }

  private async executeScalabilityTest(scenario: BenchmarkScenario, result: BenchmarkResult): Promise<void> {
    const { target, loadProfile } = scenario;
    const userLevels = [1, 5, 10, 25, 50, 100, 200];
    
    for (const users of userLevels) {
      await this.executeConcurrentRequests(users, target, result);
      await this.sleep(5000); // Wait between levels
    }
  }

  private async rampUpUsers(
    targetUsers: number,
    rampUpTime: number,
    target: BenchmarkTarget,
    result: BenchmarkResult
  ): Promise<void> {
    const rampSteps = 10;
    const stepTime = rampUpTime / rampSteps;
    const usersPerStep = Math.ceil(targetUsers / rampSteps);

    for (let i = 0; i < rampSteps; i++) {
      const currentUsers = Math.min((i + 1) * usersPerStep, targetUsers);
      await this.executeConcurrentRequests(currentUsers, target, result);
      await this.sleep(stepTime);
    }
  }

  private async executeConcurrentRequests(
    concurrentUsers: number,
    target: BenchmarkTarget,
    result: BenchmarkResult
  ): Promise<void> {
    const promises: Promise<void>[] = [];

    for (let i = 0; i < concurrentUsers; i++) {
      promises.push(this.executeSingleRequest(target, result));
    }

    await Promise.allSettled(promises);
  }

  private async executeSingleRequest(
    target: BenchmarkTarget,
    result: BenchmarkResult
  ): Promise<void> {
    const startTime = Date.now();
    let success = false;
    let status = 0;
    let error: string | undefined;
    let size = 0;

    try {
      const config: any = {
        method: target.method,
        url: target.url,
        timeout: target.timeout,
        headers: target.headers || {},
      };

      if (target.body) {
        config.data = target.body;
      }

      if (target.authentication) {
        config.headers = {
          ...config.headers,
          ...this.buildAuthHeaders(target.authentication),
        };
      }

      const response = await this.httpService.axiosRef.request(config);
      status = response.status;
      success = status >= 200 && status < 400;
      size = JSON.stringify(response.data).length;

      const endTime = Date.now();
      const responseTime = endTime - startTime;

      const sample: BenchmarkSample = {
        timestamp: new Date(),
        responseTime,
        status,
        success,
        size,
      };

      result.samples.push(sample);
      result.metrics.totalRequests++;
      
      if (success) {
        result.metrics.successfulRequests++;
      } else {
        result.metrics.failedRequests++;
        error = `HTTP ${status}`;
      }

    } catch (err) {
      const endTime = Date.now();
      const responseTime = endTime - startTime;
      success = false;
      error = err.message;

      const sample: BenchmarkSample = {
        timestamp: new Date(),
        responseTime,
        status: 0,
        success,
        error,
        size: 0,
      };

      result.samples.push(sample);
      result.metrics.totalRequests++;
      result.metrics.failedRequests++;
    }
  }

  private buildAuthHeaders(auth: BenchmarkAuthentication): Record<string, string> {
    const headers: Record<string, string> = {};

    switch (auth.type) {
      case 'bearer':
        if (auth.token) {
          headers['Authorization'] = `Bearer ${auth.token}`;
        }
        break;
      case 'basic':
        if (auth.username && auth.password) {
          const credentials = Buffer.from(`${auth.username}:${auth.password}`).toString('base64');
          headers['Authorization'] = `Basic ${credentials}`;
        }
        break;
      case 'api_key':
        if (auth.apiKey) {
          headers[auth.scheme || 'X-API-Key'] = auth.apiKey;
        }
        break;
    }

    return headers;
  }

  private calculateFinalMetrics(result: BenchmarkResult): void {
    const samples = result.samples;
    
    if (samples.length === 0) {
      return;
    }

    const responseTimes = samples.map(s => s.responseTime).sort((a, b) => a - b);
    
    result.metrics.averageResponseTime = responseTimes.reduce((sum, time) => sum + time, 0) / responseTimes.length;
    result.metrics.minResponseTime = responseTimes[0];
    result.metrics.maxResponseTime = responseTimes[responseTimes.length - 1];
    result.metrics.p50ResponseTime = responseTimes[Math.floor(responseTimes.length * 0.5)];
    result.metrics.p90ResponseTime = responseTimes[Math.floor(responseTimes.length * 0.9)];
    result.metrics.p95ResponseTime = responseTimes[Math.floor(responseTimes.length * 0.95)];
    result.metrics.p99ResponseTime = responseTimes[Math.floor(responseTimes.length * 0.99)];

    const duration = result.endTime ? result.endTime.getTime() - result.startTime.getTime() : 0;
    result.metrics.throughput = duration > 0 ? (result.metrics.successfulRequests / duration) * 1000 : 0;
    result.metrics.errorRate = result.metrics.totalRequests > 0 
      ? (result.metrics.failedRequests / result.metrics.totalRequests) * 100 
      : 0;

    // Calculate resource usage (placeholder - would integrate with monitoring)
    result.metrics.cpuUsage = 0;
    result.metrics.memoryUsage = 0;
    result.metrics.networkIn = 0;
    result.metrics.networkOut = 0;
  }

  private async checkThresholds(scenario: BenchmarkScenario, result: BenchmarkResult): Promise<void> {
    for (const threshold of scenario.thresholds) {
      const actualValue = this.getMetricValue(result.metrics, threshold.metric);
      const violation = await this.evaluateThreshold(threshold, actualValue);
      
      if (violation) {
        result.violations.push(violation);
      }
    }
  }

  private getMetricValue(metrics: BenchmarkMetrics, metric: string): number {
    switch (metric) {
      case 'response_time':
        return metrics.averageResponseTime;
      case 'throughput':
        return metrics.throughput;
      case 'error_rate':
        return metrics.errorRate;
      case 'cpu_usage':
        return metrics.cpuUsage;
      case 'memory_usage':
        return metrics.memoryUsage;
      default:
        return 0;
    }
  }

  private async evaluateThreshold(
    threshold: PerformanceThreshold,
    actualValue: number
  ): Promise<ThresholdViolation | null> {
    let violated = false;

    switch (threshold.operator) {
      case 'less_than':
        violated = actualValue >= (threshold.value as number);
        break;
      case 'greater_than':
        violated = actualValue <= (threshold.value as number);
        break;
      case 'equals':
        violated = actualValue !== (threshold.value as number);
        break;
      case 'between':
        const [min, max] = threshold.value as [number, number];
        violated = actualValue < min || actualValue > max;
        break;
    }

    if (violated) {
      return {
        threshold,
        actualValue,
        timestamp: new Date(),
        severity: threshold.severity,
      };
    }

    return null;
  }

  private generateSummary(result: BenchmarkResult): BenchmarkSummary {
    const violations = result.violations;
    const passedThresholds = violations.length === 0 ? 1 : 0;
    const failedThresholds = violations.length;
    const totalThresholds = 1;

    // Calculate overall score (0-100)
    let score = 100;
    
    // Deduct points for failed requests
    score -= (result.metrics.errorRate / 100) * 30;
    
    // Deduct points for slow response times
    if (result.metrics.averageResponseTime > 1000) {
      score -= 20;
    } else if (result.metrics.averageResponseTime > 500) {
      score -= 10;
    }
    
    // Deduct points for threshold violations
    score -= failedThresholds * 10;

    score = Math.max(0, Math.min(100, score));

    let grade: 'A' | 'B' | 'C' | 'D' | 'F';
    if (score >= 90) grade = 'A';
    else if (score >= 80) grade = 'B';
    else if (score >= 70) grade = 'C';
    else if (score >= 60) grade = 'D';
    else grade = 'F';

    const keyFindings: string[] = [];
    const recommendations: string[] = [];

    if (result.metrics.errorRate > 5) {
      keyFindings.push(`High error rate: ${result.metrics.errorRate.toFixed(2)}%`);
      recommendations.push('Investigate and fix error conditions');
    }

    if (result.metrics.averageResponseTime > 1000) {
      keyFindings.push(`Slow response times: ${result.metrics.averageResponseTime.toFixed(0)}ms average`);
      recommendations.push('Optimize application performance');
    }

    if (result.metrics.throughput < 100) {
      keyFindings.push(`Low throughput: ${result.metrics.throughput.toFixed(2)} requests/second`);
      recommendations.push('Improve system capacity and scalability');
    }

    if (violations.length > 0) {
      keyFindings.push(`${violations.length} threshold violations detected`);
      recommendations.push('Address performance threshold violations');
    }

    return {
      overallScore: score,
      performanceGrade: grade,
      keyFindings,
      recommendations,
      passedThresholds,
      failedThresholds,
      totalThresholds,
    };
  }

  async getBenchmarkResult(resultId: string): Promise<BenchmarkResult | null> {
    return this.results.get(resultId) || null;
  }

  async getBenchmarkResults(scenarioId?: string): Promise<BenchmarkResult[]> {
    const allResults = Array.from(this.results.values());
    
    if (scenarioId) {
      return allResults.filter(result => result.scenarioId === scenarioId);
    }
    
    return allResults;
  }

  async cancelBenchmark(resultId: string): Promise<void> {
    const result = this.results.get(resultId);
    if (result && result.status === BenchmarkStatus.RUNNING) {
      result.status = BenchmarkStatus.CANCELLED;
      result.endTime = new Date();
      result.duration = result.endTime.getTime() - result.startTime.getTime();
      
      this.logger.log(`Cancelled benchmark: ${resultId}`);
    }
  }

  async compareBenchmarks(
    baselineResultId: string,
    currentResultId: string
  ): Promise<BenchmarkComparison> {
    const baseline = this.results.get(baselineResultId);
    const current = this.results.get(currentResultId);

    if (!baseline || !current) {
      throw new Error('Benchmark results not found');
    }

    const improvements: MetricImprovement[] = [];
    const regressions: MetricRegression[] = [];

    // Compare key metrics
    const metrics = [
      { name: 'averageResponseTime', key: 'averageResponseTime' },
      { name: 'throughput', key: 'throughput' },
      { name: 'errorRate', key: 'errorRate' },
    ];

    for (const metric of metrics) {
      const baselineValue = baseline.metrics[metric.key as keyof BenchmarkMetrics] as number;
      const currentValue = current.metrics[metric.key as keyof BenchmarkMetrics] as number;
      
      const changePercentage = ((currentValue - baselineValue) / baselineValue) * 100;

      if (Math.abs(changePercentage) > 5) {
        if (metric.name === 'errorRate') {
          // For error rate, lower is better
          if (changePercentage < 0) {
            improvements.push({
              metric: metric.name,
              baselineValue,
              currentValue,
              improvementPercentage: Math.abs(changePercentage),
              significance: this.getSignificance(Math.abs(changePercentage)),
            });
          } else {
            regressions.push({
              metric: metric.name,
              baselineValue,
              currentValue,
              regressionPercentage: changePercentage,
              severity: this.getSeverity(changePercentage),
            });
          }
        } else {
          // For response time and throughput, check direction
          if (metric.name === 'averageResponseTime') {
            // Lower response time is better
            if (changePercentage < 0) {
              improvements.push({
                metric: metric.name,
                baselineValue,
                currentValue,
                improvementPercentage: Math.abs(changePercentage),
                significance: this.getSignificance(Math.abs(changePercentage)),
              });
            } else {
              regressions.push({
                metric: metric.name,
                baselineValue,
                currentValue,
                regressionPercentage: changePercentage,
                severity: this.getSeverity(changePercentage),
              });
            }
          } else {
            // Higher throughput is better
            if (changePercentage > 0) {
              improvements.push({
                metric: metric.name,
                baselineValue,
                currentValue,
                improvementPercentage: changePercentage,
                significance: this.getSignificance(changePercentage),
              });
            } else {
              regressions.push({
                metric: metric.name,
                baselineValue,
                currentValue,
                regressionPercentage: changePercentage,
                severity: this.getSeverity(Math.abs(changePercentage)),
              });
            }
          }
        }
      }
    }

    const scoreChange = current.summary.overallScore - baseline.summary.overallScore;
    const significantChanges = improvements.length + regressions.length;

    let overallChange: 'improved' | 'degraded' | 'stable';
    if (scoreChange > 5) {
      overallChange = 'improved';
    } else if (scoreChange < -5) {
      overallChange = 'degraded';
    } else {
      overallChange = 'stable';
    }

    let recommendation: string;
    if (overallChange === 'improved') {
      recommendation = 'Performance has improved. Continue current optimization efforts.';
    } else if (overallChange === 'degraded') {
      recommendation = 'Performance has degraded. Investigate and address regressions.';
    } else {
      recommendation = 'Performance is stable. Monitor for any significant changes.';
    }

    return {
      baseline,
      current,
      improvements,
      regressions,
      summary: {
        overallChange,
        scoreChange,
        significantChanges,
        recommendation,
      },
    };
  }

  private getSignificance(percentage: number): 'minor' | 'moderate' | 'major' {
    if (percentage < 10) return 'minor';
    if (percentage < 25) return 'moderate';
    return 'major';
  }

  private getSeverity(percentage: number): 'low' | 'medium' | 'high' | 'critical' {
    if (percentage < 10) return 'low';
    if (percentage < 25) return 'medium';
    if (percentage < 50) return 'high';
    return 'critical';
  }

  async getBenchmarkStatistics(): Promise<{
    totalScenarios: number;
    totalResults: number;
    runningBenchmarks: number;
    averageScore: number;
    performanceTrend: 'improving' | 'declining' | 'stable';
  }> {
    const scenarios = Array.from(this.scenarios.values());
    const results = Array.from(this.results.values());
    const running = results.filter(r => r.status === BenchmarkStatus.RUNNING).length;

    const completedResults = results.filter(r => r.status === BenchmarkStatus.COMPLETED);
    const averageScore = completedResults.length > 0
      ? completedResults.reduce((sum, r) => sum + r.summary.overallScore, 0) / completedResults.length
      : 0;

    // Calculate performance trend (simplified)
    const recentResults = completedResults.slice(-10);
    const olderResults = completedResults.slice(-20, -10);
    
    let performanceTrend: 'improving' | 'declining' | 'stable' = 'stable';
    
    if (recentResults.length > 0 && olderResults.length > 0) {
      const recentAvg = recentResults.reduce((sum, r) => sum + r.summary.overallScore, 0) / recentResults.length;
      const olderAvg = olderResults.reduce((sum, r) => sum + r.summary.overallScore, 0) / olderResults.length;
      
      if (recentAvg > olderAvg + 5) {
        performanceTrend = 'improving';
      } else if (recentAvg < olderAvg - 5) {
        performanceTrend = 'declining';
      }
    }

    return {
      totalScenarios: scenarios.length,
      totalResults: results.length,
      runningBenchmarks: running,
      averageScore,
      performanceTrend,
    };
  }

  private initializeMetrics(): BenchmarkMetrics {
    return {
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      averageResponseTime: 0,
      minResponseTime: 0,
      maxResponseTime: 0,
      p50ResponseTime: 0,
      p90ResponseTime: 0,
      p95ResponseTime: 0,
      p99ResponseTime: 0,
      throughput: 0,
      errorRate: 0,
      cpuUsage: 0,
      memoryUsage: 0,
      networkIn: 0,
      networkOut: 0,
    };
  }

  private initializeSummary(): BenchmarkSummary {
    return {
      overallScore: 0,
      performanceGrade: 'F',
      keyFindings: [],
      recommendations: [],
      passedThresholds: 0,
      failedThresholds: 0,
      totalThresholds: 0,
    };
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private generateScenarioId(): string {
    return `scenario_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private generateResultId(): string {
    return `result_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}
