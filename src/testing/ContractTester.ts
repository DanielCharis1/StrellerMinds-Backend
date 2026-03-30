import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';

export enum ContractTestType {
  REQUEST_RESPONSE = 'request_response',
  ASYNC_MESSAGE = 'async_message',
  EVENT_DRIVEN = 'event_driven',
  GRPC = 'grpc',
  WEBSOCKET = 'websocket',
}

export enum ContractTestStatus {
  PASSED = 'passed',
  FAILED = 'failed',
  PENDING = 'pending',
  SKIPPED = 'skipped',
}

export interface ContractDefinition {
  id: string;
  name: string;
  description: string;
  version: string;
  provider: string;
  consumer: string;
  type: ContractTestType;
  specification: any;
  metadata: {
    createdAt: Date;
    updatedAt: Date;
    tags: string[];
    environment: string;
  };
}

export interface ContractTestCase {
  id: string;
  contractId: string;
  name: string;
  description: string;
  type: ContractTestType;
  request: ContractRequest;
  response: ContractResponse;
  setup?: ContractSetup;
  teardown?: ContractTeardown;
  metadata: {
    priority: 'low' | 'medium' | 'high' | 'critical';
    timeout: number;
    retries: number;
    tags: string[];
  };
}

export interface ContractRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  path: string;
  headers?: Record<string, string>;
  query?: Record<string, any>;
  body?: any;
  authentication?: ContractAuthentication;
}

export interface ContractResponse {
  status: number;
  headers?: Record<string, string>;
  body?: any;
  schema?: any;
  rules?: ContractValidationRule[];
}

export interface ContractAuthentication {
  type: 'bearer' | 'basic' | 'api_key' | 'oauth2';
  token?: string;
  username?: string;
  password?: string;
  apiKey?: string;
  scheme?: string;
}

export interface ContractValidationRule {
  field: string;
  type: 'required' | 'format' | 'range' | 'length' | 'pattern' | 'custom';
  value?: any;
  message?: string;
  customValidator?: string;
}

export interface ContractSetup {
  type: 'database' | 'external_service' | 'file_system' | 'custom';
  action: string;
  data?: any;
  timeout?: number;
}

export interface ContractTeardown {
  type: 'database' | 'external_service' | 'file_system' | 'custom';
  action: string;
  data?: any;
  timeout?: number;
}

export interface ContractTestResult {
  id: string;
  testCaseId: string;
  contractId: string;
  status: ContractTestStatus;
  executionTime: number;
  startTime: Date;
  endTime: Date;
  request: ContractRequest;
  response?: any;
  actualResponse?: any;
  errors: ContractTestError[];
  warnings: ContractTestWarning[];
  coverage: ContractCoverage;
  metadata: {
    environment: string;
    executedBy: string;
    version: string;
  };
}

export interface ContractTestError {
  type: 'validation' | 'network' | 'timeout' | 'authentication' | 'setup' | 'teardown';
  message: string;
  field?: string;
  expected?: any;
  actual?: any;
  stack?: string;
}

export interface ContractTestWarning {
  type: 'deprecation' | 'performance' | 'security' | 'best_practice';
  message: string;
  field?: string;
  recommendation?: string;
}

export interface ContractCoverage {
  endpointsCovered: number;
  totalEndpoints: number;
  testCasesCovered: number;
  totalTestCases: number;
  coveragePercentage: number;
  uncoveredEndpoints: string[];
}

export interface ContractTestSuite {
  id: string;
  name: string;
  description: string;
  contracts: ContractDefinition[];
  testCases: ContractTestCase[];
  results: ContractTestResult[];
  metadata: {
    createdAt: Date;
    lastRun?: Date;
    environment: string;
    tags: string[];
  };
}

export interface ContractTestReport {
  suiteId: string;
  suiteName: string;
  summary: {
    totalTests: number;
    passedTests: number;
    failedTests: number;
    skippedTests: number;
    pendingTests: number;
    executionTime: number;
    successRate: number;
  };
  results: ContractTestResult[];
  coverage: ContractCoverage;
  recommendations: string[];
  generatedAt: Date;
}

@Injectable()
export class ContractTester {
  private readonly logger = new Logger(ContractTester.name);
  private readonly contracts: Map<string, ContractDefinition> = new Map();
  private readonly testCases: Map<string, ContractTestCase[]> = new Map();
  private readonly testSuites: Map<string, ContractTestSuite> = new Map();
  private readonly testResults: Map<string, ContractTestResult[]> = new Map();

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {}

  async createContract(definition: Omit<ContractDefinition, 'id' | 'metadata'>): Promise<string> {
    const contract: ContractDefinition = {
      ...definition,
      id: this.generateContractId(),
      metadata: {
        createdAt: new Date(),
        updatedAt: new Date(),
        tags: definition.tags || [],
        environment: this.configService.get<string>('NODE_ENV', 'test'),
      },
    };

    this.contracts.set(contract.id, contract);
    this.testCases.set(contract.id, []);
    
    this.logger.log(`Created contract: ${contract.name} (${contract.id})`);
    return contract.id;
  }

  async updateContract(
    contractId: string,
    updates: Partial<ContractDefinition>
  ): Promise<ContractDefinition | null> {
    const contract = this.contracts.get(contractId);
    if (!contract) {
      return null;
    }

    const updatedContract = {
      ...contract,
      ...updates,
      metadata: {
        ...contract.metadata,
        ...updates.metadata,
        updatedAt: new Date(),
      },
    };

    this.contracts.set(contractId, updatedContract);
    this.logger.log(`Updated contract: ${contract.name} (${contractId})`);
    
    return updatedContract;
  }

  async deleteContract(contractId: string): Promise<void> {
    this.contracts.delete(contractId);
    this.testCases.delete(contractId);
    this.testResults.delete(contractId);
    
    this.logger.log(`Deleted contract: ${contractId}`);
  }

  async getContract(contractId: string): Promise<ContractDefinition | null> {
    return this.contracts.get(contractId) || null;
  }

  async getAllContracts(): Promise<ContractDefinition[]> {
    return Array.from(this.contracts.values());
  }

  async getContractsByProvider(provider: string): Promise<ContractDefinition[]> {
    return Array.from(this.contracts.values()).filter(contract => contract.provider === provider);
  }

  async getContractsByConsumer(consumer: string): Promise<ContractDefinition[]> {
    return Array.from(this.contracts.values()).filter(contract => contract.consumer === consumer);
  }

  async createTestCase(
    contractId: string,
    testCase: Omit<ContractTestCase, 'id'>
  ): Promise<string> {
    const contract = this.contracts.get(contractId);
    if (!contract) {
      throw new Error(`Contract ${contractId} not found`);
    }

    const newTestCase: ContractTestCase = {
      ...testCase,
      id: this.generateTestCaseId(),
    };

    const contractTestCases = this.testCases.get(contractId) || [];
    contractTestCases.push(newTestCase);
    this.testCases.set(contractId, contractTestCases);

    this.logger.log(`Created test case: ${newTestCase.name} for contract ${contractId}`);
    return newTestCase.id;
  }

  async getTestCases(contractId: string): Promise<ContractTestCase[]> {
    return this.testCases.get(contractId) || [];
  }

  async getTestCase(contractId: string, testCaseId: string): Promise<ContractTestCase | null> {
    const testCases = this.testCases.get(contractId) || [];
    return testCases.find(tc => tc.id === testCaseId) || null;
  }

  async updateTestCase(
    contractId: string,
    testCaseId: string,
    updates: Partial<ContractTestCase>
  ): Promise<ContractTestCase | null> {
    const testCases = this.testCases.get(contractId) || [];
    const index = testCases.findIndex(tc => tc.id === testCaseId);
    
    if (index === -1) {
      return null;
    }

    const updatedTestCase = { ...testCases[index], ...updates };
    testCases[index] = updatedTestCase;
    this.testCases.set(contractId, testCases);

    this.logger.log(`Updated test case: ${testCaseId} for contract ${contractId}`);
    return updatedTestCase;
  }

  async deleteTestCase(contractId: string, testCaseId: string): Promise<void> {
    const testCases = this.testCases.get(contractId) || [];
    const index = testCases.findIndex(tc => tc.id === testCaseId);
    
    if (index !== -1) {
      testCases.splice(index, 1);
      this.testCases.set(contractId, testCases);
      this.logger.log(`Deleted test case: ${testCaseId} for contract ${contractId}`);
    }
  }

  async executeTestCase(
    contractId: string,
    testCaseId: string,
    environment: string = this.configService.get<string>('NODE_ENV', 'test')
  ): Promise<ContractTestResult> {
    const contract = this.contracts.get(contractId);
    const testCase = await this.getTestCase(contractId, testCaseId);

    if (!contract) {
      throw new Error(`Contract ${contractId} not found`);
    }

    if (!testCase) {
      throw new Error(`Test case ${testCaseId} not found`);
    }

    const startTime = new Date();
    const errors: ContractTestError[] = [];
    const warnings: ContractTestWarning[] = [];

    try {
      // Execute setup if present
      if (testCase.setup) {
        await this.executeSetup(testCase.setup);
      }

      // Execute the actual test
      const response = await this.executeRequest(testCase.request, testCase.metadata.timeout);
      
      // Validate response
      const validationErrors = await this.validateResponse(response, testCase.response);
      errors.push(...validationErrors);

      // Check for warnings
      const validationWarnings = await this.checkWarnings(response, testCase);
      warnings.push(...validationWarnings);

      // Execute teardown if present
      if (testCase.teardown) {
        await this.executeTeardown(testCase.teardown);
      }

      const endTime = new Date();
      const executionTime = endTime.getTime() - startTime.getTime();

      const result: ContractTestResult = {
        id: this.generateTestResultId(),
        testCaseId,
        contractId,
        status: errors.length === 0 ? ContractTestStatus.PASSED : ContractTestStatus.FAILED,
        executionTime,
        startTime,
        endTime,
        request: testCase.request,
        response: testCase.response,
        actualResponse: response,
        errors,
        warnings,
        coverage: await this.calculateCoverage(contractId),
        metadata: {
          environment,
          executedBy: 'system',
          version: contract.version,
        },
      };

      // Store result
      const contractResults = this.testResults.get(contractId) || [];
      contractResults.push(result);
      this.testResults.set(contractId, contractResults);

      this.logger.log(`Executed test case ${testCaseId} for contract ${contractId}: ${result.status}`);
      return result;
    } catch (error) {
      const endTime = new Date();
      const executionTime = endTime.getTime() - startTime.getTime();

      const result: ContractTestResult = {
        id: this.generateTestResultId(),
        testCaseId,
        contractId,
        status: ContractTestStatus.FAILED,
        executionTime,
        startTime,
        endTime,
        request: testCase.request,
        errors: [{
          type: 'network',
          message: error.message,
          stack: error.stack,
        }],
        warnings,
        coverage: await this.calculateCoverage(contractId),
        metadata: {
          environment,
          executedBy: 'system',
          version: contract.version,
        },
      };

      const contractResults = this.testResults.get(contractId) || [];
      contractResults.push(result);
      this.testResults.set(contractId, contractResults);

      this.logger.error(`Test case ${testCaseId} failed for contract ${contractId}:`, error);
      return result;
    }
  }

  async executeContractTests(
    contractId: string,
    environment: string = this.configService.get<string>('NODE_ENV', 'test')
  ): Promise<ContractTestResult[]> {
    const testCases = await this.getTestCases(contractId);
    const results: ContractTestResult[] = [];

    for (const testCase of testCases) {
      try {
        const result = await this.executeTestCase(contractId, testCase.id, environment);
        results.push(result);
      } catch (error) {
        this.logger.error(`Failed to execute test case ${testCase.id}:`, error);
      }
    }

    return results;
  }

  async executeTestSuite(
    suiteId: string,
    environment: string = this.configService.get<string>('NODE_ENV', 'test')
  ): Promise<ContractTestReport> {
    const suite = this.testSuites.get(suiteId);
    if (!suite) {
      throw new Error(`Test suite ${suiteId} not found`);
    }

    const startTime = new Date();
    const allResults: ContractTestResult[] = [];

    for (const contract of suite.contracts) {
      try {
        const contractResults = await this.executeContractTests(contract.id, environment);
        allResults.push(...contractResults);
      } catch (error) {
        this.logger.error(`Failed to execute tests for contract ${contract.id}:`, error);
      }
    }

    const endTime = new Date();
    const executionTime = endTime.getTime() - startTime.getTime();

    const passedTests = allResults.filter(r => r.status === ContractTestStatus.PASSED).length;
    const failedTests = allResults.filter(r => r.status === ContractTestStatus.FAILED).length;
    const skippedTests = allResults.filter(r => r.status === ContractTestStatus.SKIPPED).length;
    const pendingTests = allResults.filter(r => r.status === ContractTestStatus.PENDING).length;

    const totalCoverage = await this.calculateSuiteCoverage(suiteId);
    const recommendations = this.generateRecommendations(allResults, totalCoverage);

    const report: ContractTestReport = {
      suiteId,
      suiteName: suite.name,
      summary: {
        totalTests: allResults.length,
        passedTests,
        failedTests,
        skippedTests,
        pendingTests,
        executionTime,
        successRate: allResults.length > 0 ? (passedTests / allResults.length) * 100 : 0,
      },
      results: allResults,
      coverage: totalCoverage,
      recommendations,
      generatedAt: new Date(),
    };

    // Update suite metadata
    suite.metadata.lastRun = new Date();
    suite.results = allResults;

    this.logger.log(`Generated test report for suite ${suiteId}`);
    return report;
  }

  private async executeRequest(request: ContractRequest, timeout: number = 30000): Promise<any> {
    const config: any = {
      method: request.method,
      url: this.buildUrl(request),
      timeout,
      headers: request.headers || {},
    };

    if (request.query) {
      config.params = request.query;
    }

    if (request.body) {
      config.data = request.body;
    }

    if (request.authentication) {
      config.headers = {
        ...config.headers,
        ...this.buildAuthHeaders(request.authentication),
      };
    }

    const response = await this.httpService.axiosRef.request(config);
    return {
      status: response.status,
      headers: response.headers,
      data: response.data,
    };
  }

  private buildUrl(request: ContractRequest): string {
    const baseUrl = this.configService.get<string>('CONTRACT_TEST_BASE_URL', 'http://localhost:3000');
    return `${baseUrl}${request.path}`;
  }

  private buildAuthHeaders(auth: ContractAuthentication): Record<string, string> {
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
      case 'oauth2':
        if (auth.token) {
          headers['Authorization'] = `Bearer ${auth.token}`;
        }
        break;
    }

    return headers;
  }

  private async validateResponse(
    actualResponse: any,
    expectedResponse: ContractResponse
  ): Promise<ContractTestError[]> {
    const errors: ContractTestError[] = [];

    // Validate status code
    if (actualResponse.status !== expectedResponse.status) {
      errors.push({
        type: 'validation',
        message: 'Status code mismatch',
        expected: expectedResponse.status,
        actual: actualResponse.status,
      });
    }

    // Validate headers
    if (expectedResponse.headers) {
      for (const [key, expectedValue] of Object.entries(expectedResponse.headers)) {
        const actualValue = actualResponse.headers[key];
        if (actualValue !== expectedValue) {
          errors.push({
            type: 'validation',
            message: `Header ${key} mismatch`,
            field: key,
            expected: expectedValue,
            actual: actualValue,
          });
        }
      }
    }

    // Validate body
    if (expectedResponse.body) {
      const bodyErrors = await this.validateResponseBody(
        actualResponse.data,
        expectedResponse.body
      );
      errors.push(...bodyErrors);
    }

    // Validate schema
    if (expectedResponse.schema) {
      const schemaErrors = await this.validateResponseSchema(
        actualResponse.data,
        expectedResponse.schema
      );
      errors.push(...schemaErrors);
    }

    // Validate custom rules
    if (expectedResponse.rules) {
      const ruleErrors = await this.validateCustomRules(
        actualResponse.data,
        expectedResponse.rules
      );
      errors.push(...ruleErrors);
    }

    return errors;
  }

  private async validateResponseBody(
    actual: any,
    expected: any,
    path: string = ''
  ): Promise<ContractTestError[]> {
    const errors: ContractTestError[] = [];

    if (typeof expected === 'object' && expected !== null) {
      if (typeof actual !== 'object' || actual === null) {
        errors.push({
          type: 'validation',
          message: `Expected object at ${path}`,
          field: path,
          expected,
          actual,
        });
        return errors;
      }

      for (const [key, expectedValue] of Object.entries(expected)) {
        const currentPath = path ? `${path}.${key}` : key;
        const actualValue = actual[key];

        if (actualValue === undefined) {
          errors.push({
            type: 'validation',
            message: `Missing required field: ${currentPath}`,
            field: currentPath,
            expected: expectedValue,
          });
        } else {
          const nestedErrors = await this.validateResponseBody(
            actualValue,
            expectedValue,
            currentPath
          );
          errors.push(...nestedErrors);
        }
      }
    } else if (actual !== expected) {
      errors.push({
        type: 'validation',
        message: `Value mismatch at ${path}`,
        field: path,
        expected,
        actual,
      });
    }

    return errors;
  }

  private async validateResponseSchema(data: any, schema: any): Promise<ContractTestError[]> {
    // This would integrate with a JSON schema validator like AJV
    // For now, return empty array as placeholder
    return [];
  }

  private async validateCustomRules(
    data: any,
    rules: ContractValidationRule[]
  ): Promise<ContractTestError[]> {
    const errors: ContractTestError[] = [];

    for (const rule of rules) {
      try {
        const value = this.getFieldValue(data, rule.field);
        const isValid = await this.applyValidationRule(value, rule);

        if (!isValid) {
          errors.push({
            type: 'validation',
            message: rule.message || `Validation failed for field ${rule.field}`,
            field: rule.field,
            expected: rule.value,
            actual: value,
          });
        }
      } catch (error) {
        errors.push({
          type: 'validation',
          message: `Error validating field ${rule.field}: ${error.message}`,
          field: rule.field,
        });
      }
    }

    return errors;
  }

  private getFieldValue(data: any, field: string): any {
    return field.split('.').reduce((obj, key) => obj?.[key], data);
  }

  private async applyValidationRule(value: any, rule: ContractValidationRule): Promise<boolean> {
    switch (rule.type) {
      case 'required':
        return value !== undefined && value !== null && value !== '';
      case 'format':
        return new RegExp(rule.value).test(value);
      case 'range':
        if (typeof value === 'number') {
          const [min, max] = rule.value;
          return value >= min && value <= max;
        }
        return false;
      case 'length':
        if (typeof value === 'string' || Array.isArray(value)) {
          const [min, max] = rule.value;
          return value.length >= min && value.length <= max;
        }
        return false;
      case 'pattern':
        return new RegExp(rule.value).test(value);
      case 'custom':
        // Execute custom validator (would need a sandbox environment)
        return true;
      default:
        return true;
    }
  }

  private async checkWarnings(
    response: any,
    testCase: ContractTestCase
  ): Promise<ContractTestWarning[]> {
    const warnings: ContractTestWarning[] = [];

    // Check for deprecated endpoints
    if (response.headers?.['x-deprecated'] === 'true') {
      warnings.push({
        type: 'deprecation',
        message: 'Endpoint is deprecated',
        recommendation: 'Update to use the newer endpoint',
      });
    }

    // Check for performance warnings
    if (response.responseTime && response.responseTime > 5000) {
      warnings.push({
        type: 'performance',
        message: 'Response time is slow',
        recommendation: 'Consider optimizing the endpoint',
      });
    }

    // Check for security warnings
    if (!response.headers?.['x-content-type-options']) {
      warnings.push({
        type: 'security',
        message: 'Missing security headers',
        recommendation: 'Add X-Content-Type-Options header',
      });
    }

    return warnings;
  }

  private async executeSetup(setup: ContractSetup): Promise<void> {
    switch (setup.type) {
      case 'database':
        // Execute database setup
        break;
      case 'external_service':
        // Call external service
        break;
      case 'file_system':
        // Create files or directories
        break;
      case 'custom':
        // Execute custom setup script
        break;
    }
  }

  private async executeTeardown(teardown: ContractTeardown): Promise<void> {
    switch (teardown.type) {
      case 'database':
        // Clean up database
        break;
      case 'external_service':
        // Call external service cleanup
        break;
      case 'file_system':
        // Remove files or directories
        break;
      case 'custom':
        // Execute custom teardown script
        break;
    }
  }

  private async calculateCoverage(contractId: string): Promise<ContractCoverage> {
    const testCases = await this.getTestCases(contractId);
    const contract = this.contracts.get(contractId);
    
    if (!contract) {
      return {
        endpointsCovered: 0,
        totalEndpoints: 0,
        testCasesCovered: testCases.length,
        totalTestCases: testCases.length,
        coveragePercentage: 0,
        uncoveredEndpoints: [],
      };
    }

    const endpoints = this.extractEndpointsFromContract(contract);
    const testedEndpoints = new Set(
      testCases.map(tc => `${tc.request.method} ${tc.request.path}`)
    );

    const uncoveredEndpoints = endpoints.filter(
      endpoint => !testedEndpoints.has(endpoint)
    );

    const coveragePercentage = endpoints.length > 0
      ? (testedEndpoints.size / endpoints.length) * 100
      : 0;

    return {
      endpointsCovered: testedEndpoints.size,
      totalEndpoints: endpoints.length,
      testCasesCovered: testCases.length,
      totalTestCases: testCases.length,
      coveragePercentage,
      uncoveredEndpoints,
    };
  }

  private async calculateSuiteCoverage(suiteId: string): Promise<ContractCoverage> {
    const suite = this.testSuites.get(suiteId);
    if (!suite) {
      return {
        endpointsCovered: 0,
        totalEndpoints: 0,
        testCasesCovered: 0,
        totalTestCases: 0,
        coveragePercentage: 0,
        uncoveredEndpoints: [],
      };
    }

    let totalEndpoints = 0;
    let coveredEndpoints = 0;
    let totalTestCases = 0;
    let coveredTestCases = 0;
    const uncoveredEndpoints: string[] = [];

    for (const contract of suite.contracts) {
      const coverage = await this.calculateCoverage(contract.id);
      totalEndpoints += coverage.totalEndpoints;
      coveredEndpoints += coverage.endpointsCovered;
      totalTestCases += coverage.totalTestCases;
      coveredTestCases += coverage.testCasesCovered;
      uncoveredEndpoints.push(...coverage.uncoveredEndpoints);
    }

    const coveragePercentage = totalEndpoints > 0
      ? (coveredEndpoints / totalEndpoints) * 100
      : 0;

    return {
      endpointsCovered: coveredEndpoints,
      totalEndpoints,
      testCasesCovered: coveredTestCases,
      totalTestCases,
      coveragePercentage,
      uncoveredEndpoints,
    };
  }

  private extractEndpointsFromContract(contract: ContractDefinition): string[] {
    // Extract endpoints from contract specification
    // This would depend on the contract format (OpenAPI, GraphQL, etc.)
    return [];
  }

  private generateRecommendations(
    results: ContractTestResult[],
    coverage: ContractCoverage
  ): string[] {
    const recommendations: string[] = [];

    if (coverage.coveragePercentage < 80) {
      recommendations.push('Increase test coverage to at least 80%');
    }

    const failedTests = results.filter(r => r.status === ContractTestStatus.FAILED);
    if (failedTests.length > 0) {
      recommendations.push(`Fix ${failedTests.length} failing test cases`);
    }

    const slowTests = results.filter(r => r.executionTime > 5000);
    if (slowTests.length > 0) {
      recommendations.push('Optimize slow test cases for better performance');
    }

    const warningCount = results.reduce((sum, r) => sum + r.warnings.length, 0);
    if (warningCount > 0) {
      recommendations.push(`Address ${warningCount} warnings in test results`);
    }

    return recommendations;
  }

  async createTestSuite(
    name: string,
    description: string,
    contractIds: string[],
    tags: string[] = []
  ): Promise<string> {
    const suite: ContractTestSuite = {
      id: this.generateSuiteId(),
      name,
      description,
      contracts: contractIds.map(id => this.contracts.get(id)).filter(Boolean) as ContractDefinition[],
      testCases: [],
      results: [],
      metadata: {
        createdAt: new Date(),
        environment: this.configService.get<string>('NODE_ENV', 'test'),
        tags,
      },
    };

    // Collect all test cases from contracts
    for (const contractId of contractIds) {
      const testCases = await this.getTestCases(contractId);
      suite.testCases.push(...testCases);
    }

    this.testSuites.set(suite.id, suite);
    this.logger.log(`Created test suite: ${suite.name} (${suite.id})`);
    
    return suite.id;
  }

  async getTestSuite(suiteId: string): Promise<ContractTestSuite | null> {
    return this.testSuites.get(suiteId) || null;
  }

  async getAllTestSuites(): Promise<ContractTestSuite[]> {
    return Array.from(this.testSuites.values());
  }

  async getTestResults(contractId: string): Promise<ContractTestResult[]> {
    return this.testResults.get(contractId) || [];
  }

  async getTestStatistics(): Promise<{
    totalContracts: number;
    totalTestCases: number;
    totalTestResults: number;
    averageCoverage: number;
    successRate: number;
  }> {
    const contracts = Array.from(this.contracts.values());
    let totalTestCases = 0;
    let totalResults = 0;
    let totalCoverage = 0;
    let passedTests = 0;

    for (const contract of contracts) {
      const testCases = await this.getTestCases(contract.id);
      totalTestCases += testCases.length;

      const results = await this.getTestResults(contract.id);
      totalResults += results.length;
      passedTests += results.filter(r => r.status === ContractTestStatus.PASSED).length;

      const coverage = await this.calculateCoverage(contract.id);
      totalCoverage += coverage.coveragePercentage;
    }

    const averageCoverage = contracts.length > 0 ? totalCoverage / contracts.length : 0;
    const successRate = totalResults > 0 ? (passedTests / totalResults) * 100 : 0;

    return {
      totalContracts: contracts.length,
      totalTestCases,
      totalTestResults: totalResults,
      averageCoverage,
      successRate,
    };
  }

  private generateContractId(): string {
    return `contract_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private generateTestCaseId(): string {
    return `testcase_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private generateTestResultId(): string {
    return `result_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private generateSuiteId(): string {
    return `suite_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}
