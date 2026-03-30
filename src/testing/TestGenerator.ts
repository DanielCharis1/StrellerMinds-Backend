import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';

export enum TestType {
  UNIT = 'unit',
  INTEGRATION = 'integration',
  E2E = 'e2e',
  PERFORMANCE = 'performance',
  SECURITY = 'security',
  CONTRACT = 'contract',
}

export enum TestFramework {
  JEST = 'jest',
  MOCHA = 'mocha',
  CYPRESS = 'cypress',
  PLAYWRIGHT = 'playwright',
  POSTMAN = 'postman',
  ARTILLERY = 'artillery',
}

export interface APITestSpec {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  path: string;
  parameters?: Record<string, any>;
  headers?: Record<string, string>;
  body?: any;
  expectedStatus: number;
  expectedResponse?: any;
  assertions?: TestAssertion[];
}

export interface TestAssertion {
  type: 'status' | 'header' | 'body' | 'response_time' | 'schema';
  property?: string;
  operator: 'equals' | 'contains' | 'not_equals' | 'greater_than' | 'less_than' | 'exists' | 'not_exists';
  value: any;
  description?: string;
}

export interface GeneratedTest {
  id: string;
  name: string;
  description: string;
  type: TestType;
  framework: TestFramework;
  spec: APITestSpec;
  code: string;
  metadata: {
    generatedAt: Date;
    source: 'swagger' | 'openapi' | 'manual' | 'ai';
    complexity: 'low' | 'medium' | 'high';
    tags: string[];
  };
}

export interface TestGenerationConfig {
  framework: TestFramework;
  outputDirectory: string;
  includeAuthentication: boolean;
  includeErrorHandling: boolean;
  includeDataValidation: boolean;
  generateNegativeTests: boolean;
  generatePositiveTests: boolean;
  generateEdgeCaseTests: boolean;
  maxTestDepth: number;
  customAssertions?: TestAssertion[];
}

export interface APIEndpoint {
  path: string;
  method: string;
  summary?: string;
  description?: string;
  parameters?: any[];
  requestBody?: any;
  responses?: Record<string, any>;
  tags?: string[];
  security?: any[];
}

@Injectable()
export class TestGenerator {
  private readonly logger = new Logger(TestGenerator.name);
  private readonly generatedTests: Map<string, GeneratedTest> = new Map();

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {}

  async generateTestsFromOpenAPI(
    openApiSpec: any,
    config: Partial<TestGenerationConfig> = {}
  ): Promise<GeneratedTest[]> {
    const fullConfig = this.mergeConfig(config);
    const tests: GeneratedTest[] = [];

    try {
      const endpoints = this.extractEndpoints(openApiSpec);
      
      for (const endpoint of endpoints) {
        const endpointTests = await this.generateTestsForEndpoint(endpoint, fullConfig);
        tests.push(...endpointTests);
      }

      this.logger.log(`Generated ${tests.length} tests from OpenAPI spec`);
      return tests;
    } catch (error) {
      this.logger.error('Failed to generate tests from OpenAPI spec:', error);
      throw error;
    }
  }

  async generateTestsFromSwagger(
    swaggerSpec: any,
    config: Partial<TestGenerationConfig> = {}
  ): Promise<GeneratedTest[]> {
    return this.generateTestsFromOpenAPI(swaggerSpec, config);
  }

  async generateTestForEndpoint(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest> {
    const testSpec = this.convertEndpointToTestSpec(endpoint);
    const testCode = await this.generateTestCode(testSpec, config);
    
    const test: GeneratedTest = {
      id: this.generateTestId(),
      name: this.generateTestName(endpoint),
      description: endpoint.description || `Test for ${endpoint.method} ${endpoint.path}`,
      type: TestType.INTEGRATION,
      framework: config.framework,
      spec: testSpec,
      code: testCode,
      metadata: {
        generatedAt: new Date(),
        source: 'swagger',
        complexity: this.calculateComplexity(endpoint),
        tags: endpoint.tags || [],
      },
    };

    this.generatedTests.set(test.id, test);
    return test;
  }

  async generateTestsForEndpoint(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest[]> {
    const tests: GeneratedTest[] = [];

    if (config.generatePositiveTests) {
      tests.push(await this.generatePositiveTest(endpoint, config));
    }

    if (config.generateNegativeTests) {
      tests.push(...await this.generateNegativeTests(endpoint, config));
    }

    if (config.generateEdgeCaseTests) {
      tests.push(...await this.generateEdgeCaseTests(endpoint, config));
    }

    return tests;
  }

  private async generatePositiveTest(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest> {
    const testSpec: APITestSpec = {
      method: endpoint.method as any,
      path: endpoint.path,
      expectedStatus: this.getDefaultSuccessStatus(endpoint.method),
      assertions: this.generatePositiveAssertions(endpoint),
    };

    if (endpoint.requestBody) {
      testSpec.body = this.generateValidRequestBody(endpoint.requestBody);
    }

    if (endpoint.parameters) {
      testSpec.parameters = this.generateValidParameters(endpoint.parameters);
    }

    const testCode = await this.generateTestCode(testSpec, config);

    return {
      id: this.generateTestId(),
      name: `${this.generateTestName(endpoint)} - Positive Case`,
      description: `Positive test case for ${endpoint.method} ${endpoint.path}`,
      type: TestType.INTEGRATION,
      framework: config.framework,
      spec: testSpec,
      code: testCode,
      metadata: {
        generatedAt: new Date(),
        source: 'swagger',
        complexity: 'low',
        tags: [...(endpoint.tags || []), 'positive'],
      },
    };
  }

  private async generateNegativeTests(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest[]> {
    const tests: GeneratedTest[] = [];

    // Test invalid parameters
    if (endpoint.parameters) {
      const invalidParamTest = await this.generateInvalidParameterTest(endpoint, config);
      tests.push(invalidParamTest);
    }

    // Test invalid request body
    if (endpoint.requestBody) {
      const invalidBodyTest = await this.generateInvalidBodyTest(endpoint, config);
      tests.push(invalidBodyTest);
    }

    // Test unauthorized access
    if (endpoint.security && endpoint.security.length > 0) {
      const unauthorizedTest = await this.generateUnauthorizedTest(endpoint, config);
      tests.push(unauthorizedTest);
    }

    return tests;
  }

  private async generateEdgeCaseTests(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest[]> {
    const tests: GeneratedTest[] = [];

    // Test with maximum data sizes
    if (endpoint.requestBody) {
      const maxDataTest = await this.generateMaxDataTest(endpoint, config);
      tests.push(maxDataTest);
    }

    // Test with special characters
    if (endpoint.parameters) {
      const specialCharTest = await this.generateSpecialCharacterTest(endpoint, config);
      tests.push(specialCharTest);
    }

    return tests;
  }

  private async generateInvalidParameterTest(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest> {
    const testSpec: APITestSpec = {
      method: endpoint.method as any,
      path: endpoint.path,
      expectedStatus: 400,
      parameters: this.generateInvalidParameters(endpoint.parameters || []),
      assertions: [
        {
          type: 'status',
          operator: 'equals',
          value: 400,
          description: 'Should return 400 for invalid parameters',
        },
      ],
    };

    const testCode = await this.generateTestCode(testSpec, config);

    return {
      id: this.generateTestId(),
      name: `${this.generateTestName(endpoint)} - Invalid Parameters`,
      description: `Test with invalid parameters for ${endpoint.method} ${endpoint.path}`,
      type: TestType.INTEGRATION,
      framework: config.framework,
      spec: testSpec,
      code: testCode,
      metadata: {
        generatedAt: new Date(),
        source: 'swagger',
        complexity: 'medium',
        tags: [...(endpoint.tags || []), 'negative', 'invalid-params'],
      },
    };
  }

  private async generateInvalidBodyTest(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest> {
    const testSpec: APITestSpec = {
      method: endpoint.method as any,
      path: endpoint.path,
      expectedStatus: 400,
      body: this.generateInvalidRequestBody(endpoint.requestBody!),
      assertions: [
        {
          type: 'status',
          operator: 'equals',
          value: 400,
          description: 'Should return 400 for invalid request body',
        },
      ],
    };

    const testCode = await this.generateTestCode(testSpec, config);

    return {
      id: this.generateTestId(),
      name: `${this.generateTestName(endpoint)} - Invalid Body`,
      description: `Test with invalid request body for ${endpoint.method} ${endpoint.path}`,
      type: TestType.INTEGRATION,
      framework: config.framework,
      spec: testSpec,
      code: testCode,
      metadata: {
        generatedAt: new Date(),
        source: 'swagger',
        complexity: 'medium',
        tags: [...(endpoint.tags || []), 'negative', 'invalid-body'],
      },
    };
  }

  private async generateUnauthorizedTest(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest> {
    const testSpec: APITestSpec = {
      method: endpoint.method as any,
      path: endpoint.path,
      expectedStatus: 401,
      assertions: [
        {
          type: 'status',
          operator: 'equals',
          value: 401,
          description: 'Should return 401 when unauthorized',
        },
      ],
    };

    if (endpoint.requestBody) {
      testSpec.body = this.generateValidRequestBody(endpoint.requestBody);
    }

    const testCode = await this.generateTestCode(testSpec, config);

    return {
      id: this.generateTestId(),
      name: `${this.generateTestName(endpoint)} - Unauthorized`,
      description: `Test unauthorized access for ${endpoint.method} ${endpoint.path}`,
      type: TestType.SECURITY,
      framework: config.framework,
      spec: testSpec,
      code: testCode,
      metadata: {
        generatedAt: new Date(),
        source: 'swagger',
        complexity: 'medium',
        tags: [...(endpoint.tags || []), 'security', 'unauthorized'],
      },
    };
  }

  private async generateMaxDataTest(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest> {
    const testSpec: APITestSpec = {
      method: endpoint.method as any,
      path: endpoint.path,
      expectedStatus: this.getDefaultSuccessStatus(endpoint.method),
      body: this.generateMaxSizeRequestBody(endpoint.requestBody!),
      assertions: [
        {
          type: 'status',
          operator: 'equals',
          value: this.getDefaultSuccessStatus(endpoint.method),
          description: 'Should handle maximum data size',
        },
        {
          type: 'response_time',
          operator: 'less_than',
          value: 5000,
          description: 'Response time should be reasonable',
        },
      ],
    };

    const testCode = await this.generateTestCode(testSpec, config);

    return {
      id: this.generateTestId(),
      name: `${this.generateTestName(endpoint)} - Max Data Size`,
      description: `Test with maximum data size for ${endpoint.method} ${endpoint.path}`,
      type: TestType.PERFORMANCE,
      framework: config.framework,
      spec: testSpec,
      code: testCode,
      metadata: {
        generatedAt: new Date(),
        source: 'swagger',
        complexity: 'high',
        tags: [...(endpoint.tags || []), 'performance', 'max-data'],
      },
    };
  }

  private async generateSpecialCharacterTest(
    endpoint: APIEndpoint,
    config: TestGenerationConfig
  ): Promise<GeneratedTest> {
    const testSpec: APITestSpec = {
      method: endpoint.method as any,
      path: endpoint.path,
      expectedStatus: this.getDefaultSuccessStatus(endpoint.method),
      parameters: this.generateSpecialCharacterParameters(endpoint.parameters || []),
      assertions: [
        {
          type: 'status',
          operator: 'equals',
          value: this.getDefaultSuccessStatus(endpoint.method),
          description: 'Should handle special characters',
        },
      ],
    };

    const testCode = await this.generateTestCode(testSpec, config);

    return {
      id: this.generateTestId(),
      name: `${this.generateTestName(endpoint)} - Special Characters`,
      description: `Test with special characters for ${endpoint.method} ${endpoint.path}`,
      type: TestType.INTEGRATION,
      framework: config.framework,
      spec: testSpec,
      code: testCode,
      metadata: {
        generatedAt: new Date(),
        source: 'swagger',
        complexity: 'medium',
        tags: [...(endpoint.tags || []), 'edge-case', 'special-chars'],
      },
    };
  }

  private async generateTestCode(
    spec: APITestSpec,
    config: TestGenerationConfig
  ): Promise<string> {
    switch (config.framework) {
      case TestFramework.JEST:
        return this.generateJestTest(spec, config);
      case TestFramework.MOCHA:
        return this.generateMochaTest(spec, config);
      case TestFramework.POSTMAN:
        return this.generatePostmanTest(spec, config);
      default:
        throw new Error(`Unsupported framework: ${config.framework}`);
    }
  }

  private generateJestTest(spec: APITestSpec, config: TestGenerationConfig): string {
    const testName = `Test ${spec.method} ${spec.path}`;
    let testCode = `
describe('${testName}', () => {
  test('should respond correctly', async () => {
    const response = await request(app)
      .${spec.method.toLowerCase()}('${spec.path}')`;

    if (spec.parameters) {
      Object.entries(spec.parameters).forEach(([key, value]) => {
        testCode += `\n      .query({ ${key}: ${JSON.stringify(value)} })`;
      });
    }

    if (spec.body) {
      testCode += `\n      .send(${JSON.stringify(spec.body, null, 2)})`;
    }

    if (spec.headers) {
      Object.entries(spec.headers).forEach(([key, value]) => {
        testCode += `\n      .set('${key}', '${value}')`;
      });
    }

    testCode += `\n      .expect(${spec.expectedStatus});`;

    if (spec.assertions && spec.assertions.length > 0) {
      testCode += `\n    
    // Custom assertions`;
      spec.assertions.forEach(assertion => {
        testCode += this.generateAssertionCode(assertion, 'response');
      });
    }

    testCode += `
  });
});`;

    return testCode;
  }

  private generateMochaTest(spec: APITestSpec, config: TestGenerationConfig): string {
    const testName = `Test ${spec.method} ${spec.path}`;
    let testCode = `
describe('${testName}', () => {
  it('should respond correctly', async () => {
    const response = await chai.request(app)
      .${spec.method.toLowerCase()}('${spec.path}')`;

    if (spec.parameters) {
      Object.entries(spec.parameters).forEach(([key, value]) => {
        testCode += `\n      .query({ ${key}: ${JSON.stringify(value)} })`;
      });
    }

    if (spec.body) {
      testCode += `\n      .send(${JSON.stringify(spec.body, null, 2)})`;
    }

    if (spec.headers) {
      Object.entries(spec.headers).forEach(([key, value]) => {
        testCode += `\n      .set('${key}', '${value}')`;
      });
    }

    testCode += `\n      .expect(${spec.expectedStatus});`;

    if (spec.assertions && spec.assertions.length > 0) {
      testCode += `\n    
    // Custom assertions`;
      spec.assertions.forEach(assertion => {
        testCode += this.generateAssertionCode(assertion, 'response');
      });
    }

    testCode += `
  });
});`;

    return testCode;
  }

  private generatePostmanTest(spec: APITestSpec, config: TestGenerationConfig): string {
    const postmanTest = {
      info: {
        name: `Generated Test - ${spec.method} ${spec.path}`,
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      item: [
        {
          name: `${spec.method} ${spec.path}`,
          request: {
            method: spec.method,
            header: Object.entries(spec.headers || {}).map(([key, value]) => ({
              key,
              value,
            })),
            url: {
              raw: `{{baseUrl}}${spec.path}`,
              host: ['{{baseUrl}}'],
              path: spec.path.split('/').filter(Boolean),
            },
          },
          response: [],
        },
      ],
    };

    if (spec.body) {
      (postmanTest.item[0].request as any).body = {
        mode: 'raw',
        raw: JSON.stringify(spec.body, null, 2),
        options: {
          raw: {
            language: 'json',
          },
        },
      };
    }

    return JSON.stringify(postmanTest, null, 2);
  }

  private generateAssertionCode(assertion: TestAssertion, responseVar: string): string {
    switch (assertion.type) {
      case 'status':
        return `\n    expect(${responseVar}.status).toBe(${assertion.value});`;
      case 'header':
        return `\n    expect(${responseVar}.headers['${assertion.property}']).toBe(${JSON.stringify(assertion.value)});`;
      case 'body':
        return `\n    expect(${responseVar}.body.${assertion.property}).${this.getJestOperator(assertion.operator)}(${JSON.stringify(assertion.value)});`;
      case 'response_time':
        return `\n    expect(${responseVar}.responseTime).${this.getJestOperator(assertion.operator)}(${assertion.value});`;
      default:
        return '';
    }
  }

  private getJestOperator(operator: string): string {
    switch (operator) {
      case 'equals':
        return 'toBe';
      case 'contains':
        return 'toContain';
      case 'not_equals':
        return 'not.toBe';
      case 'greater_than':
        return 'toBeGreaterThan';
      case 'less_than':
        return 'toBeLessThan';
      case 'exists':
        return 'toBeDefined';
      case 'not_exists':
        return 'toBeUndefined';
      default:
        return 'toBe';
    }
  }

  private extractEndpoints(openApiSpec: any): APIEndpoint[] {
    const endpoints: APIEndpoint[] = [];
    const paths = openApiSpec.paths || {};

    for (const [path, pathItem] of Object.entries(paths)) {
      const methods = ['get', 'post', 'put', 'delete', 'patch'];
      
      for (const method of methods) {
        if (pathItem[method]) {
          endpoints.push({
            path,
            method: method.toUpperCase(),
            summary: pathItem[method].summary,
            description: pathItem[method].description,
            parameters: pathItem[method].parameters,
            requestBody: pathItem[method].requestBody,
            responses: pathItem[method].responses,
            tags: pathItem[method].tags,
            security: pathItem[method].security,
          });
        }
      }
    }

    return endpoints;
  }

  private convertEndpointToTestSpec(endpoint: APIEndpoint): APITestSpec {
    return {
      method: endpoint.method as any,
      path: endpoint.path,
      expectedStatus: this.getDefaultSuccessStatus(endpoint.method),
      assertions: this.generatePositiveAssertions(endpoint),
    };
  }

  private getDefaultSuccessStatus(method: string): number {
    switch (method.toUpperCase()) {
      case 'POST':
        return 201;
      case 'DELETE':
        return 204;
      default:
        return 200;
    }
  }

  private generatePositiveAssertions(endpoint: APIEndpoint): TestAssertion[] {
    const assertions: TestAssertion[] = [
      {
        type: 'status',
        operator: 'equals',
        value: this.getDefaultSuccessStatus(endpoint.method),
        description: 'Should return success status',
      },
    ];

    if (endpoint.responses && endpoint.responses['200']) {
      const successResponse = endpoint.responses['200'];
      if (successResponse.content && successResponse.content['application/json']) {
        assertions.push({
          type: 'header',
          property: 'content-type',
          operator: 'contains',
          value: 'application/json',
          description: 'Should return JSON response',
        });
      }
    }

    return assertions;
  }

  private generateValidRequestBody(requestBody: any): any {
    const content = requestBody.content || {};
    const jsonContent = content['application/json'];

    if (jsonContent && jsonContent.schema) {
      return this.generateValidDataFromSchema(jsonContent.schema);
    }

    return {};
  }

  private generateInvalidRequestBody(requestBody: any): any {
    const validBody = this.generateValidRequestBody(requestBody);
    
    if (typeof validBody === 'object' && validBody !== null) {
      const invalidBody = { ...validBody };
      const firstKey = Object.keys(invalidBody)[0];
      if (firstKey) {
        invalidBody[firstKey] = null;
      }
      return invalidBody;
    }

    return null;
  }

  private generateMaxSizeRequestBody(requestBody: any): any {
    const validBody = this.generateValidRequestBody(requestBody);
    
    if (typeof validBody === 'object' && validBody !== null) {
      const maxBody = { ...validBody };
      Object.keys(maxBody).forEach(key => {
        if (typeof maxBody[key] === 'string') {
          maxBody[key] = 'a'.repeat(10000); // 10KB string
        }
      });
      return maxBody;
    }

    return validBody;
  }

  private generateValidParameters(parameters: any[]): Record<string, any> {
    const params: Record<string, any> = {};

    for (const param of parameters) {
      if (param.in === 'query' || param.in === 'path') {
        params[param.name] = this.generateValidValueForSchema(param.schema);
      }
    }

    return params;
  }

  private generateInvalidParameters(parameters: any[]): Record<string, any> {
    const params: Record<string, any> = {};

    for (const param of parameters) {
      if (param.in === 'query') {
        params[param.name] = this.generateInvalidValueForSchema(param.schema);
      }
    }

    return params;
  }

  private generateSpecialCharacterParameters(parameters: any[]): Record<string, any> {
    const params: Record<string, any> = {};

    for (const param of parameters) {
      if (param.in === 'query' && param.schema.type === 'string') {
        params[param.name] = 'test!@#$%^&*()_+-=[]{}|;:,.<>?';
      } else {
        params[param.name] = this.generateValidValueForSchema(param.schema);
      }
    }

    return params;
  }

  private generateValidDataFromSchema(schema: any): any {
    if (schema.type === 'object' && schema.properties) {
      const obj: any = {};
      for (const [key, prop] of Object.entries(schema.properties)) {
        obj[key] = this.generateValidValueForSchema(prop);
      }
      return obj;
    } else if (schema.type === 'array' && schema.items) {
      return [this.generateValidValueForSchema(schema.items)];
    } else {
      return this.generateValidValueForSchema(schema);
    }
  }

  private generateValidValueForSchema(schema: any): any {
    switch (schema.type) {
      case 'string':
        if (schema.enum) {
          return schema.enum[0];
        }
        return schema.format === 'email' ? 'test@example.com' : 'test-string';
      case 'number':
      case 'integer':
        return schema.minimum ? schema.minimum : 1;
      case 'boolean':
        return true;
      case 'array':
        return schema.items ? [this.generateValidValueForSchema(schema.items)] : [];
      case 'object':
        return this.generateValidDataFromSchema(schema);
      default:
        return null;
    }
  }

  private generateInvalidValueForSchema(schema: any): any {
    switch (schema.type) {
      case 'string':
        return 123;
      case 'number':
      case 'integer':
        return 'invalid-number';
      case 'boolean':
        return 'invalid-boolean';
      case 'array':
        return 'invalid-array';
      case 'object':
        return 'invalid-object';
      default:
        return null;
    }
  }

  private generateTestName(endpoint: APIEndpoint): string {
    return `${endpoint.method} ${endpoint.path}`.replace(/[{}]/g, '').replace(/\//g, '_');
  }

  private calculateComplexity(endpoint: APIEndpoint): 'low' | 'medium' | 'high' {
    let complexity = 0;

    if (endpoint.parameters && endpoint.parameters.length > 0) {
      complexity += endpoint.parameters.length;
    }

    if (endpoint.requestBody) {
      complexity += 2;
    }

    if (endpoint.responses && Object.keys(endpoint.responses).length > 2) {
      complexity += 2;
    }

    if (endpoint.security && endpoint.security.length > 0) {
      complexity += 1;
    }

    if (complexity <= 2) return 'low';
    if (complexity <= 5) return 'medium';
    return 'high';
  }

  private mergeConfig(userConfig: Partial<TestGenerationConfig>): TestGenerationConfig {
    const defaultConfig: TestGenerationConfig = {
      framework: TestFramework.JEST,
      outputDirectory: './tests/generated',
      includeAuthentication: true,
      includeErrorHandling: true,
      includeDataValidation: true,
      generateNegativeTests: true,
      generatePositiveTests: true,
      generateEdgeCaseTests: false,
      maxTestDepth: 3,
    };

    return { ...defaultConfig, ...userConfig };
  }

  private generateTestId(): string {
    return `test_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  async getGeneratedTest(testId: string): Promise<GeneratedTest | null> {
    return this.generatedTests.get(testId) || null;
  }

  async getAllGeneratedTests(): Promise<GeneratedTest[]> {
    return Array.from(this.generatedTests.values());
  }

  async getTestsByType(type: TestType): Promise<GeneratedTest[]> {
    return Array.from(this.generatedTests.values()).filter(test => test.type === type);
  }

  async getTestsByFramework(framework: TestFramework): Promise<GeneratedTest[]> {
    return Array.from(this.generatedTests.values()).filter(test => test.framework === framework);
  }

  async getTestsByTag(tag: string): Promise<GeneratedTest[]> {
    return Array.from(this.generatedTests.values()).filter(test => 
      test.metadata.tags.includes(tag)
    );
  }

  async saveTestsToFile(tests: GeneratedTest[], filePath: string): Promise<void> {
    const fs = require('fs').promises;
    const path = require('path');

    const testsByFramework = tests.reduce((acc, test) => {
      if (!acc[test.framework]) {
        acc[test.framework] = [];
      }
      acc[test.framework].push(test);
      return acc;
    }, {} as Record<TestFramework, GeneratedTest[]>);

    for (const [framework, frameworkTests] of Object.entries(testsByFramework)) {
      const frameworkDir = path.join(filePath, framework);
      await fs.mkdir(frameworkDir, { recursive: true });

      for (const test of frameworkTests) {
        const testFileName = `${test.name.replace(/[^a-zA-Z0-9]/g, '_')}.test.js`;
        const testFilePath = path.join(frameworkDir, testFileName);
        await fs.writeFile(testFilePath, test.code, 'utf-8');
      }
    }

    this.logger.log(`Saved ${tests.length} tests to ${filePath}`);
  }

  async getTestStatistics(): Promise<{
    totalTests: number;
    testsByType: Record<TestType, number>;
    testsByFramework: Record<TestFramework, number>;
    testsByComplexity: Record<'low' | 'medium' | 'high', number>;
    averageComplexity: number;
  }> {
    const tests = Array.from(this.generatedTests.values());

    const testsByType: Record<TestType, number> = {} as any;
    const testsByFramework: Record<TestFramework, number> = {} as any;
    const testsByComplexity: Record<'low' | 'medium' | 'high', number> = { low: 0, medium: 0, high: 0 };

    tests.forEach(test => {
      testsByType[test.type] = (testsByType[test.type] || 0) + 1;
      testsByFramework[test.framework] = (testsByFramework[test.framework] || 0) + 1;
      testsByComplexity[test.metadata.complexity]++;
    });

    const complexityScores = { low: 1, medium: 2, high: 3 };
    const averageComplexity = tests.length > 0
      ? tests.reduce((sum, test) => sum + complexityScores[test.metadata.complexity], 0) / tests.length
      : 0;

    return {
      totalTests: tests.length,
      testsByType,
      testsByFramework,
      testsByComplexity,
      averageComplexity,
    };
  }

  async deleteGeneratedTest(testId: string): Promise<void> {
    this.generatedTests.delete(testId);
    this.logger.log(`Deleted generated test ${testId}`);
  }

  async clearAllGeneratedTests(): Promise<void> {
    this.generatedTests.clear();
    this.logger.log('Cleared all generated tests');
  }
}
