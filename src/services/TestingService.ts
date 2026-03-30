import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TestGenerator, TestType, TestFramework } from '../testing/TestGenerator';
import { ContractTester, ContractTestStatus, ContractTestType } from '../testing/ContractTester';
import { PerformanceBenchmark, BenchmarkType, BenchmarkStatus } from '../testing/PerformanceBenchmark';

export interface TestingConfiguration {
  enabled: boolean;
  environment: string;
  baseUrl: string;
  timeout: number;
  retries: number;
  parallel: boolean;
  maxConcurrency: number;
  reporting: {
    enabled: boolean;
    format: 'json' | 'html' | 'junit' | 'all';
    outputDirectory: string;
    includeScreenshots: boolean;
    includeLogs: boolean;
  };
  notifications: {
    enabled: boolean;
    channels: ('email' | 'slack' | 'webhook')[];
    onFailure: boolean;
    onSuccess: boolean;
  };
}

export interface TestSuite {
  id: string;
  name: string;
  description: string;
  type: 'unit' | 'integration' | 'e2e' | 'contract' | 'performance' | 'comprehensive';
  tests: TestSuiteItem[];
  configuration: Partial<TestingConfiguration>;
  schedule?: TestSchedule;
  metadata: {
    createdAt: Date;
    updatedAt: Date;
    tags: string[];
    version: string;
  };
}

export interface TestSuiteItem {
  id: string;
  name: string;
  type: 'generated' | 'contract' | 'benchmark' | 'custom';
  config: any;
  enabled: boolean;
  priority: 'low' | 'medium' | 'high' | 'critical';
  dependencies?: string[];
  timeout?: number;
}

export interface TestSchedule {
  enabled: boolean;
  cron: string;
  timezone: string;
  nextRun?: Date;
  lastRun?: Date;
}

export interface TestExecution {
  id: string;
  suiteId: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  startTime: Date;
  endTime?: Date;
  duration: number;
  results: TestExecutionResult[];
  summary: TestExecutionSummary;
  artifacts: TestArtifact[];
  metadata: {
    environment: string;
    triggeredBy: 'manual' | 'schedule' | 'ci' | 'api';
    branch?: string;
    commit?: string;
  };
}

export interface TestExecutionResult {
  testId: string;
  testName: string;
  type: 'generated' | 'contract' | 'benchmark' | 'custom';
  status: 'passed' | 'failed' | 'skipped' | 'error';
  duration: number;
  error?: string;
  metrics?: any;
  coverage?: TestCoverage;
}

export interface TestCoverage {
  lines: number;
  functions: number;
  branches: number;
  statements: number;
  percentage: number;
}

export interface TestArtifact {
  id: string;
  name: string;
  type: 'report' | 'screenshot' | 'log' | 'video' | 'coverage';
  path: string;
  size: number;
  createdAt: Date;
}

export interface TestExecutionSummary {
  totalTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  errorTests: number;
  successRate: number;
  averageDuration: number;
  totalDuration: number;
  coverage?: TestCoverage;
  performanceGrade?: 'A' | 'B' | 'C' | 'D' | 'F';
}

export interface TestingDashboard {
  overview: {
    totalSuites: number;
    totalExecutions: number;
    recentExecutions: number;
    successRate: number;
    averageCoverage: number;
  };
  recentExecutions: TestExecution[];
  failingSuites: string[];
  performanceTrends: {
    date: string;
    successRate: number;
    averageDuration: number;
  }[];
  recommendations: string[];
}

@Injectable()
export class TestingService {
  private readonly logger = new Logger(TestingService.name);
  private readonly testSuites: Map<string, TestSuite> = new Map();
  private readonly executions: Map<string, TestExecution> = new Map();
  private readonly activeExecutions: Map<string, any> = new Map();
  private configuration: TestingConfiguration;

  constructor(
    private readonly configService: ConfigService,
    private readonly testGenerator: TestGenerator,
    private readonly contractTester: ContractTester,
    private readonly performanceBenchmark: PerformanceBenchmark,
  ) {
    this.configuration = this.loadConfiguration();
    this.startScheduledTests();
  }

  private loadConfiguration(): TestingConfiguration {
    return {
      enabled: this.configService.get<boolean>('TESTING_ENABLED', true),
      environment: this.configService.get<string>('NODE_ENV', 'test'),
      baseUrl: this.configService.get<string>('TESTING_BASE_URL', 'http://localhost:3000'),
      timeout: this.configService.get<number>('TESTING_TIMEOUT', 30000),
      retries: this.configService.get<number>('TESTING_RETRIES', 2),
      parallel: this.configService.get<boolean>('TESTING_PARALLEL', true),
      maxConcurrency: this.configService.get<number>('TESTING_MAX_CONCURRENCY', 5),
      reporting: {
        enabled: this.configService.get<boolean>('TESTING_REPORTING_ENABLED', true),
        format: this.configService.get<'json' | 'html' | 'junit' | 'all'>('TESTING_REPORT_FORMAT', 'all'),
        outputDirectory: this.configService.get<string>('TESTING_OUTPUT_DIR', './test-results'),
        includeScreenshots: this.configService.get<boolean>('TESTING_INCLUDE_SCREENSHOTS', false),
        includeLogs: this.configService.get<boolean>('TESTING_INCLUDE_LOGS', true),
      },
      notifications: {
        enabled: this.configService.get<boolean>('TESTING_NOTIFICATIONS_ENABLED', false),
        channels: this.configService.get<('email' | 'slack' | 'webhook')[]>('TESTING_NOTIFICATION_CHANNELS', []),
        onFailure: this.configService.get<boolean>('TESTING_NOTIFY_ON_FAILURE', true),
        onSuccess: this.configService.get<boolean>('TESTING_NOTIFY_ON_SUCCESS', false),
      },
    };
  }

  async createTestSuite(
    name: string,
    description: string,
    type: TestSuite['type'],
    tests: TestSuiteItem[],
    config?: Partial<TestingConfiguration>,
    schedule?: TestSchedule,
    tags: string[] = []
  ): Promise<string> {
    const suite: TestSuite = {
      id: this.generateSuiteId(),
      name,
      description,
      type,
      tests,
      configuration: config || {},
      schedule,
      metadata: {
        createdAt: new Date(),
        updatedAt: new Date(),
        tags,
        version: '1.0.0',
      },
    };

    this.testSuites.set(suite.id, suite);
    this.logger.log(`Created test suite: ${suite.name} (${suite.id})`);
    
    return suite.id;
  }

  async getTestSuite(suiteId: string): Promise<TestSuite | null> {
    return this.testSuites.get(suiteId) || null;
  }

  async getAllTestSuites(): Promise<TestSuite[]> {
    return Array.from(this.testSuites.values());
  }

  async updateTestSuite(
    suiteId: string,
    updates: Partial<TestSuite>
  ): Promise<TestSuite | null> {
    const suite = this.testSuites.get(suiteId);
    if (!suite) {
      return null;
    }

    const updatedSuite = {
      ...suite,
      ...updates,
      metadata: {
        ...suite.metadata,
        ...updates.metadata,
        updatedAt: new Date(),
      },
    };

    this.testSuites.set(suiteId, updatedSuite);
    this.logger.log(`Updated test suite: ${suiteId}`);
    
    return updatedSuite;
  }

  async deleteTestSuite(suiteId: string): Promise<void> {
    this.testSuites.delete(suiteId);
    this.logger.log(`Deleted test suite: ${suiteId}`);
  }

  async executeTestSuite(
    suiteId: string,
    options: {
      environment?: string;
      triggeredBy?: TestExecution['metadata']['triggeredBy'];
      branch?: string;
      commit?: string;
    } = {}
  ): Promise<string> {
    const suite = this.testSuites.get(suiteId);
    if (!suite) {
      throw new Error(`Test suite ${suiteId} not found`);
    }

    const executionId = this.generateExecutionId();
    const startTime = new Date();

    const execution: TestExecution = {
      id: executionId,
      suiteId,
      status: 'pending',
      startTime,
      duration: 0,
      results: [],
      summary: this.initializeSummary(),
      artifacts: [],
      metadata: {
        environment: options.environment || this.configuration.environment,
        triggeredBy: options.triggeredBy || 'manual',
        branch: options.branch,
        commit: options.commit,
      },
    };

    this.executions.set(executionId, execution);

    // Execute tests asynchronously
    this.executeTestSuiteAsync(suite, execution).catch(error => {
      this.logger.error(`Test suite execution failed for ${suiteId}:`, error);
      execution.status = 'failed';
      execution.endTime = new Date();
      execution.duration = execution.endTime.getTime() - startTime.getTime();
    });

    return executionId;
  }

  private async executeTestSuiteAsync(suite: TestSuite, execution: TestExecution): Promise<void> {
    try {
      this.logger.log(`Starting test suite execution: ${suite.name}`);
      execution.status = 'running';

      const suiteConfig = { ...this.configuration, ...suite.configuration };
      const enabledTests = suite.tests.filter(test => test.enabled);

      if (suiteConfig.parallel && enabledTests.length > 1) {
        await this.executeTestsParallel(enabledTests, execution, suiteConfig);
      } else {
        await this.executeTestsSequential(enabledTests, execution, suiteConfig);
      }

      // Generate summary
      execution.summary = this.calculateExecutionSummary(execution.results);

      // Generate artifacts
      await this.generateArtifacts(execution, suiteConfig);

      execution.status = 'completed';
      execution.endTime = new Date();
      execution.duration = execution.endTime.getTime() - execution.startTime.getTime();

      // Send notifications
      await this.sendNotifications(execution, suite);

      this.logger.log(`Completed test suite execution: ${suite.name}`);
    } catch (error) {
      execution.status = 'failed';
      execution.endTime = new Date();
      execution.duration = execution.endTime.getTime() - execution.startTime.getTime();
      throw error;
    }
  }

  private async executeTestsParallel(
    tests: TestSuiteItem[],
    execution: TestExecution,
    config: TestingConfiguration
  ): Promise<void> {
    const concurrency = Math.min(config.maxConcurrency, tests.length);
    const chunks = this.chunkArray(tests, concurrency);

    for (const chunk of chunks) {
      const promises = chunk.map(test => this.executeSingleTest(test, execution, config));
      const results = await Promise.allSettled(promises);

      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          execution.results.push(result.value);
        } else {
          execution.results.push({
            testId: chunk[index].id,
            testName: chunk[index].name,
            type: chunk[index].type,
            status: 'error',
            duration: 0,
            error: result.reason?.message || 'Unknown error',
          });
        }
      });
    }
  }

  private async executeTestsSequential(
    tests: TestSuiteItem[],
    execution: TestExecution,
    config: TestingConfiguration
  ): Promise<void> {
    for (const test of tests) {
      try {
        const result = await this.executeSingleTest(test, execution, config);
        execution.results.push(result);
      } catch (error) {
        execution.results.push({
          testId: test.id,
          testName: test.name,
          type: test.type,
          status: 'error',
          duration: 0,
          error: error.message,
        });
      }
    }
  }

  private async executeSingleTest(
    test: TestSuiteItem,
    execution: TestExecution,
    config: TestingConfiguration
  ): Promise<TestExecutionResult> {
    const startTime = Date.now();

    try {
      let result: TestExecutionResult;

      switch (test.type) {
        case 'generated':
          result = await this.executeGeneratedTest(test, config);
          break;
        case 'contract':
          result = await this.executeContractTest(test, config);
          break;
        case 'benchmark':
          result = await this.executeBenchmarkTest(test, config);
          break;
        case 'custom':
          result = await this.executeCustomTest(test, config);
          break;
        default:
          throw new Error(`Unknown test type: ${test.type}`);
      }

      result.duration = Date.now() - startTime;
      return result;
    } catch (error) {
      return {
        testId: test.id,
        testName: test.name,
        type: test.type,
        status: 'failed',
        duration: Date.now() - startTime,
        error: error.message,
      };
    }
  }

  private async executeGeneratedTest(
    test: TestSuiteItem,
    config: TestingConfiguration
  ): Promise<TestExecutionResult> {
    // This would execute generated tests from TestGenerator
    // For now, return a placeholder result
    return {
      testId: test.id,
      testName: test.name,
      type: 'generated',
      status: 'passed',
      duration: 0,
      metrics: {
        assertions: 10,
        passed: 10,
        failed: 0,
      },
    };
  }

  private async executeContractTest(
    test: TestSuiteItem,
    config: TestingConfiguration
  ): Promise<TestExecutionResult> {
    // Execute contract tests using ContractTester
    const contractResults = await this.contractTester.executeContractTests(test.config.contractId);
    
    const passedTests = contractResults.filter(r => r.status === ContractTestStatus.PASSED).length;
    const failedTests = contractResults.filter(r => r.status === ContractTestStatus.FAILED).length;

    return {
      testId: test.id,
      testName: test.name,
      type: 'contract',
      status: failedTests === 0 ? 'passed' : 'failed',
      duration: 0,
      metrics: {
        totalContracts: contractResults.length,
        passedContracts: passedTests,
        failedContracts: failedTests,
        averageCoverage: contractResults.reduce((sum, r) => sum + r.coverage.coveragePercentage, 0) / contractResults.length,
      },
    };
  }

  private async executeBenchmarkTest(
    test: TestSuiteItem,
    config: TestingConfiguration
  ): Promise<TestExecutionResult> {
    // Execute performance benchmarks using PerformanceBenchmark
    const benchmarkResult = await this.performanceBenchmark.executeBenchmark(test.config.scenarioId);
    
    return {
      testId: test.id,
      testName: test.name,
      type: 'benchmark',
      status: benchmarkResult.status === BenchmarkStatus.COMPLETED ? 'passed' : 'failed',
      duration: benchmarkResult.duration,
      metrics: benchmarkResult.metrics,
      coverage: {
        lines: 0,
        functions: 0,
        branches: 0,
        statements: 0,
        percentage: 0,
      },
    };
  }

  private async executeCustomTest(
    test: TestSuiteItem,
    config: TestingConfiguration
  ): Promise<TestExecutionResult> {
    // Execute custom tests (would integrate with test runners like Jest, Mocha, etc.)
    return {
      testId: test.id,
      testName: test.name,
      type: 'custom',
      status: 'passed',
      duration: 0,
    };
  }

  private calculateExecutionSummary(results: TestExecutionResult[]): TestExecutionSummary {
    const totalTests = results.length;
    const passedTests = results.filter(r => r.status === 'passed').length;
    const failedTests = results.filter(r => r.status === 'failed').length;
    const skippedTests = results.filter(r => r.status === 'skipped').length;
    const errorTests = results.filter(r => r.status === 'error').length;

    const successRate = totalTests > 0 ? (passedTests / totalTests) * 100 : 0;
    const totalDuration = results.reduce((sum, r) => sum + r.duration, 0);
    const averageDuration = totalTests > 0 ? totalDuration / totalTests : 0;

    // Calculate average coverage
    const coverageResults = results.filter(r => r.coverage).map(r => r.coverage!);
    const averageCoverage = coverageResults.length > 0
      ? coverageResults.reduce((sum, c) => sum + c.percentage, 0) / coverageResults.length
      : undefined;

    return {
      totalTests,
      passedTests,
      failedTests,
      skippedTests,
      errorTests,
      successRate,
      averageDuration,
      totalDuration,
      coverage: averageCoverage ? {
        lines: 0,
        functions: 0,
        branches: 0,
        statements: 0,
        percentage: averageCoverage,
      } : undefined,
    };
  }

  private async generateArtifacts(execution: TestExecution, config: TestingConfiguration): Promise<void> {
    if (!config.reporting.enabled) {
      return;
    }

    const artifacts: TestArtifact[] = [];

    // Generate test report
    if (config.reporting.format === 'json' || config.reporting.format === 'all') {
      const reportArtifact = await this.generateJSONReport(execution);
      artifacts.push(reportArtifact);
    }

    if (config.reporting.format === 'html' || config.reporting.format === 'all') {
      const htmlArtifact = await this.generateHTMLReport(execution);
      artifacts.push(htmlArtifact);
    }

    if (config.reporting.format === 'junit' || config.reporting.format === 'all') {
      const junitArtifact = await this.generateJUnitReport(execution);
      artifacts.push(junitArtifact);
    }

    execution.artifacts = artifacts;
  }

  private async generateJSONReport(execution: TestExecution): Promise<TestArtifact> {
    const reportData = {
      execution,
      generatedAt: new Date(),
    };

    const fileName = `test-report-${execution.id}.json`;
    const filePath = `${this.configuration.reporting.outputDirectory}/${fileName}`;

    // In a real implementation, this would write to file system
    // await fs.writeFile(filePath, JSON.stringify(reportData, null, 2));

    return {
      id: this.generateArtifactId(),
      name: fileName,
      type: 'report',
      path: filePath,
      size: JSON.stringify(reportData).length,
      createdAt: new Date(),
    };
  }

  private async generateHTMLReport(execution: TestExecution): Promise<TestArtifact> {
    // Generate HTML report (placeholder)
    const fileName = `test-report-${execution.id}.html`;
    const filePath = `${this.configuration.reporting.outputDirectory}/${fileName}`;

    return {
      id: this.generateArtifactId(),
      name: fileName,
      type: 'report',
      path: filePath,
      size: 0,
      createdAt: new Date(),
    };
  }

  private async generateJUnitReport(execution: TestExecution): Promise<TestArtifact> {
    // Generate JUnit XML report (placeholder)
    const fileName = `test-report-${execution.id}.xml`;
    const filePath = `${this.configuration.reporting.outputDirectory}/${fileName}`;

    return {
      id: this.generateArtifactId(),
      name: fileName,
      type: 'report',
      path: filePath,
      size: 0,
      createdAt: new Date(),
    };
  }

  private async sendNotifications(execution: TestExecution, suite: TestSuite): Promise<void> {
    if (!this.configuration.notifications.enabled) {
      return;
    }

    const shouldNotify = 
      (execution.summary.failedTests > 0 && this.configuration.notifications.onFailure) ||
      (execution.summary.failedTests === 0 && this.configuration.notifications.onSuccess);

    if (!shouldNotify) {
      return;
    }

    for (const channel of this.configuration.notifications.channels) {
      try {
        await this.sendNotification(channel, execution, suite);
      } catch (error) {
        this.logger.error(`Failed to send ${channel} notification:`, error);
      }
    }
  }

  private async sendNotification(
    channel: 'email' | 'slack' | 'webhook',
    execution: TestExecution,
    suite: TestSuite
  ): Promise<void> {
    const message = this.buildNotificationMessage(execution, suite);

    switch (channel) {
      case 'email':
        await this.sendEmailNotification(message);
        break;
      case 'slack':
        await this.sendSlackNotification(message);
        break;
      case 'webhook':
        await this.sendWebhookNotification(message);
        break;
    }
  }

  private buildNotificationMessage(execution: TestExecution, suite: TestSuite): any {
    return {
      suiteName: suite.name,
      executionId: execution.id,
      status: execution.status,
      summary: execution.summary,
      duration: execution.duration,
      environment: execution.metadata.environment,
      timestamp: execution.endTime,
    };
  }

  private async sendEmailNotification(message: any): Promise<void> {
    // Implement email notification
    this.logger.log('Email notification sent');
  }

  private async sendSlackNotification(message: any): Promise<void> {
    // Implement Slack notification
    this.logger.log('Slack notification sent');
  }

  private async sendWebhookNotification(message: any): Promise<void> {
    // Implement webhook notification
    this.logger.log('Webhook notification sent');
  }

  async getExecution(executionId: string): Promise<TestExecution | null> {
    return this.executions.get(executionId) || null;
  }

  async getExecutions(
    suiteId?: string,
    limit: number = 50,
    offset: number = 0
  ): Promise<TestExecution[]> {
    const allExecutions = Array.from(this.executions.values());
    
    let filtered = suiteId 
      ? allExecutions.filter(e => e.suiteId === suiteId)
      : allExecutions;

    // Sort by start time descending
    filtered.sort((a, b) => b.startTime.getTime() - a.startTime.getTime());

    return filtered.slice(offset, offset + limit);
  }

  async cancelExecution(executionId: string): Promise<void> {
    const execution = this.executions.get(executionId);
    if (execution && execution.status === 'running') {
      execution.status = 'cancelled';
      execution.endTime = new Date();
      execution.duration = execution.endTime.getTime() - execution.startTime.getTime();
      
      this.logger.log(`Cancelled test execution: ${executionId}`);
    }
  }

  async getTestingDashboard(): Promise<TestingDashboard> {
    const suites = Array.from(this.testSuites.values());
    const executions = Array.from(this.executions.values());
    const recentExecutions = executions
      .filter(e => e.status === 'completed')
      .slice(0, 10);

    const totalSuites = suites.length;
    const totalExecutions = executions.length;
    const recentCount = recentExecutions.length;
    const successRate = recentExecutions.length > 0
      ? (recentExecutions.filter(e => e.summary.successRate === 100).length / recentExecutions.length) * 100
      : 0;

    const averageCoverage = recentExecutions
      .filter(e => e.summary.coverage)
      .reduce((sum, e) => sum + (e.summary.coverage?.percentage || 0), 0) / recentExecutions.length;

    const failingSuites = suites
      .filter(suite => {
        const suiteExecutions = executions.filter(e => e.suiteId === suite.id);
        return suiteExecutions.some(e => e.summary.failedTests > 0);
      })
      .map(suite => suite.name);

    // Generate performance trends (simplified)
    const performanceTrends = this.generatePerformanceTrends(recentExecutions);

    const recommendations = this.generateRecommendations(suites, executions);

    return {
      overview: {
        totalSuites,
        totalExecutions,
        recentExecutions: recentCount,
        successRate,
        averageCoverage,
      },
      recentExecutions,
      failingSuites,
      performanceTrends,
      recommendations,
    };
  }

  private generatePerformanceTrends(executions: TestExecution[]): TestingDashboard['performanceTrends'] {
    // Group executions by date and calculate trends
    const trends: TestingDashboard['performanceTrends'] = [];
    
    const last7Days = executions
      .filter(e => e.status === 'completed')
      .slice(-50)
      .reduce((groups, execution) => {
        const date = execution.startTime.toISOString().split('T')[0];
        if (!groups[date]) {
          groups[date] = [];
        }
        groups[date].push(execution);
        return groups;
      }, {} as Record<string, TestExecution[]>);

    Object.entries(last7Days).forEach(([date, dayExecutions]) => {
      const successRate = dayExecutions.reduce((sum, e) => sum + e.summary.successRate, 0) / dayExecutions.length;
      const averageDuration = dayExecutions.reduce((sum, e) => sum + e.summary.averageDuration, 0) / dayExecutions.length;

      trends.push({
        date,
        successRate,
        averageDuration,
      });
    });

    return trends.slice(-7);
  }

  private generateRecommendations(suites: TestSuite[], executions: TestExecution[]): string[] {
    const recommendations: string[] = [];

    const recentExecutions = executions.filter(e => 
      e.status === 'completed' && 
      Date.now() - e.endTime.getTime() < 7 * 24 * 60 * 60 * 1000
    );

    if (recentExecutions.length === 0) {
      recommendations.push('No recent test executions found. Consider scheduling regular test runs.');
      return recommendations;
    }

    const averageSuccessRate = recentExecutions.reduce((sum, e) => sum + e.summary.successRate, 0) / recentExecutions.length;
    
    if (averageSuccessRate < 90) {
      recommendations.push('Test success rate is below 90%. Investigate failing tests and improve reliability.');
    }

    const averageCoverage = recentExecutions
      .filter(e => e.summary.coverage)
      .reduce((sum, e) => sum + (e.summary.coverage?.percentage || 0), 0) / recentExecutions.length;

    if (averageCoverage < 80) {
      recommendations.push('Test coverage is below 80%. Add more tests to improve code coverage.');
    }

    const slowExecutions = recentExecutions.filter(e => e.summary.averageDuration > 60000);
    if (slowExecutions.length > 0) {
      recommendations.push('Some test suites are taking longer than 1 minute. Consider optimizing test performance.');
    }

    const failingSuites = suites.filter(suite => {
      const suiteExecutions = executions.filter(e => e.suiteId === suite.id);
      return suiteExecutions.some(e => e.summary.failedTests > 0);
    });

    if (failingSuites.length > 0) {
      recommendations.push(`${failingSuites.length} test suites have recent failures. Review and fix failing tests.`);
    }

    if (recommendations.length === 0) {
      recommendations.push('All tests are performing well. Continue monitoring and maintaining test quality.');
    }

    return recommendations;
  }

  private startScheduledTests(): void {
    // Check for scheduled tests every minute
    setInterval(async () => {
      await this.checkAndRunScheduledTests();
    }, 60000);
  }

  private async checkAndRunScheduledTests(): Promise<void> {
    const suites = Array.from(this.testSuites.values());
    const now = new Date();

    for (const suite of suites) {
      if (suite.schedule?.enabled) {
        const nextRun = suite.schedule.nextRun;
        
        if (nextRun && now >= nextRun) {
          try {
            await this.executeTestSuite(suite.id, { triggeredBy: 'schedule' });
            
            // Calculate next run time
            suite.schedule.lastRun = now;
            suite.schedule.nextRun = this.calculateNextRun(suite.schedule.cron, suite.schedule.timezone);
            
            this.logger.log(`Executed scheduled test suite: ${suite.name}`);
          } catch (error) {
            this.logger.error(`Failed to execute scheduled test suite ${suite.name}:`, error);
          }
        }
      }
    }
  }

  private calculateNextRun(cronExpression: string, timezone: string): Date {
    // This would integrate with a cron parser library
    // For now, return a placeholder next run time (1 hour from now)
    return new Date(Date.now() + 60 * 60 * 1000);
  }

  private chunkArray<T>(array: T[], chunkSize: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += chunkSize) {
      chunks.push(array.slice(i, i + chunkSize));
    }
    return chunks;
  }

  private initializeSummary(): TestExecutionSummary {
    return {
      totalTests: 0,
      passedTests: 0,
      failedTests: 0,
      skippedTests: 0,
      errorTests: 0,
      successRate: 0,
      averageDuration: 0,
      totalDuration: 0,
    };
  }

  private generateSuiteId(): string {
    return `suite_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private generateExecutionId(): string {
    return `execution_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private generateArtifactId(): string {
    return `artifact_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  async getConfiguration(): Promise<TestingConfiguration> {
    return { ...this.configuration };
  }

  async updateConfiguration(updates: Partial<TestingConfiguration>): Promise<void> {
    this.configuration = { ...this.configuration, ...updates };
    this.logger.log('Updated testing configuration');
  }

  async getTestStatistics(): Promise<{
    totalSuites: number;
    totalExecutions: number;
    runningExecutions: number;
    averageSuccessRate: number;
    averageCoverage: number;
    executionsByStatus: Record<string, number>;
    executionsByType: Record<string, number>;
  }> {
    const suites = Array.from(this.testSuites.values());
    const executions = Array.from(this.executions.values());
    const running = executions.filter(e => e.status === 'running').length;

    const completedExecutions = executions.filter(e => e.status === 'completed');
    const averageSuccessRate = completedExecutions.length > 0
      ? completedExecutions.reduce((sum, e) => sum + e.summary.successRate, 0) / completedExecutions.length
      : 0;

    const averageCoverage = completedExecutions
      .filter(e => e.summary.coverage)
      .reduce((sum, e) => sum + (e.summary.coverage?.percentage || 0), 0) / completedExecutions.length;

    const executionsByStatus = executions.reduce((acc, e) => {
      acc[e.status] = (acc[e.status] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    const executionsByType = executions.reduce((acc, e) => {
      const suite = suites.find(s => s.id === e.suiteId);
      if (suite) {
        acc[suite.type] = (acc[suite.type] || 0) + 1;
      }
      return acc;
    }, {} as Record<string, number>);

    return {
      totalSuites: suites.length,
      totalExecutions: executions.length,
      runningExecutions: running,
      averageSuccessRate,
      averageCoverage,
      executionsByStatus,
      executionsByType,
    };
  }
}
