import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as xml2js from 'xml2js';
import { deflateRaw } from 'zlib';

export interface SAMLConfig {
  entryPoint: string;
  issuer: string;
  cert: string;
  privateKey?: string;
  signatureAlgorithm: string;
  digestAlgorithm: string;
  nameIdFormat?: string;
  attributeConsumingServiceIndex?: string;
  authnContextClassRef?: string;
  wantAssertionsSigned?: boolean;
  wantAssertionsEncrypted?: boolean;
  metadataUrl?: string;
}

export interface SAMLRequest {
  id: string;
  request: string;
  relayState?: string;
  destination: string;
}

export interface SAMLResponse {
  id: string;
  issuer: string;
  nameId?: string;
  nameIdFormat?: string;
  attributes: Record<string, string[]>;
  conditions?: {
    notBefore?: Date;
    notOnOrAfter?: Date;
  };
  audience?: string;
  assertionId?: string;
  signatureValid: boolean;
  conditionsValid: boolean;
}

export interface SAMLUser {
  id: string;
  email?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  attributes: Record<string, string[]>;
  sessionIndex?: string;
}

@Injectable()
export class SAMLProviderService {
  private readonly logger = new Logger(SAMLProviderService.name);
  private readonly configs: Map<string, SAMLConfig> = new Map();
  private readonly requests: Map<string, { timestamp: Date; relayState?: string }> = new Map();

  constructor(private readonly configService: ConfigService) {
    this.initializeConfigs();
  }

  private initializeConfigs(): void {
    const defaultConfig: SAMLConfig = {
      entryPoint: this.configService.get<string>('SAML_ENTRY_POINT', ''),
      issuer: this.configService.get<string>('SAML_ISSUER', ''),
      cert: this.configService.get<string>('SAML_CERT', ''),
      privateKey: this.configService.get<string>('SAML_PRIVATE_KEY'),
      signatureAlgorithm: this.configService.get<string>('SAML_SIGNATURE_ALGORITHM', 'rsa-sha256'),
      digestAlgorithm: this.configService.get<string>('SAML_DIGEST_ALGORITHM', 'sha256'),
      nameIdFormat: this.configService.get<string>('SAML_NAME_ID_FORMAT', 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'),
      authnContextClassRef: this.configService.get<string>('SAML_AUTHN_CONTEXT_CLASS_REF', 'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport'),
      wantAssertionsSigned: this.configService.get<boolean>('SAML_WANT_ASSERTIONS_SIGNED', true),
      wantAssertionsEncrypted: this.configService.get<boolean>('SAML_WANT_ASSERTIONS_ENCRYPTED', false),
      metadataUrl: this.configService.get<string>('SAML_METADATA_URL'),
    };

    this.configs.set('default', defaultConfig);

    const additionalProviders = this.configService.get<string>('SAML_ADDITIONAL_PROVIDERS', '').split(',');
    additionalProviders.forEach(provider => {
      const providerName = provider.trim();
      if (providerName) {
        this.configs.set(providerName, {
          ...defaultConfig,
          entryPoint: this.configService.get<string>(`SAML_${providerName.toUpperCase()}_ENTRY_POINT`),
          issuer: this.configService.get<string>(`SAML_${providerName.toUpperCase()}_ISSUER`),
          cert: this.configService.get<string>(`SAML_${providerName.toUpperCase()}_CERT`),
          privateKey: this.configService.get<string>(`SAML_${providerName.toUpperCase()}_PRIVATE_KEY`),
        });
      }
    });
  }

  createAuthRequest(providerId: string = 'default', relayState?: string): SAMLRequest {
    const config = this.configs.get(providerId);
    if (!config) {
      throw new Error(`SAML provider ${providerId} not configured`);
    }

    const id = `_${crypto.randomBytes(20).toString('hex')}`;
    const timestamp = new Date().toISOString();
    
    const request = this.buildSAMLRequest(config, id, timestamp);
    const encodedRequest = this.encodeRequest(request);
    
    this.requests.set(id, { timestamp: new Date(), relayState });

    return {
      id,
      request: encodedRequest,
      relayState,
      destination: config.entryPoint,
    };
  }

  private buildSAMLRequest(config: SAMLConfig, id: string, timestamp: string): string {
    const request = `
      <samlp:AuthnRequest 
        xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
        ID="${id}"
        Version="2.0"
        IssueInstant="${timestamp}"
        Destination="${config.entryPoint}"
        ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"
        AssertionConsumerServiceURL="${config.issuer}/auth/saml/acs"
        >
        <saml:Issuer>${config.issuer}</saml:Issuer>
        ${config.nameIdFormat ? `<samlp:NameIDPolicy Format="${config.nameIdFormat}" AllowCreate="true" />` : ''}
        ${config.authnContextClassRef ? `
        <samlp:RequestedAuthnContext Comparison="exact">
          <saml:AuthnContextClassRef>${config.authnContextClassRef}</saml:AuthnContextClassRef>
        </samlp:RequestedAuthnContext>` : ''}
      </samlp:AuthnRequest>
    `;

    return request.trim();
  }

  private encodeRequest(request: string): string {
    return Buffer.from(request).toString('base64');
  }

  private deflateEncode(request: string): string {
    return new Promise((resolve, reject) => {
      deflateRaw(Buffer.from(request), (err, buffer) => {
        if (err) {
          reject(err);
        } else {
          resolve(buffer.toString('base64'));
        }
      });
    });
  }

  async processResponse(
    samlResponse: string,
    relayState?: string,
    providerId: string = 'default'
  ): Promise<SAMLResponse> {
    const config = this.configs.get(providerId);
    if (!config) {
      throw new Error(`SAML provider ${providerId} not configured`);
    }

    try {
      const decodedResponse = Buffer.from(samlResponse, 'base64').toString();
      const parsedResponse = await this.parseXML(decodedResponse);
      
      const response = this.extractSAMLResponse(parsedResponse, config);
      
      if (response.signatureValid && response.conditionsValid) {
        this.logger.log(`Successfully processed SAML response from ${providerId}`);
      } else {
        this.logger.warn(`SAML response validation failed for ${providerId}`);
      }

      return response;
    } catch (error) {
      this.logger.error(`Failed to process SAML response:`, error);
      throw error;
    }
  }

  private async parseXML(xml: string): Promise<any> {
    const parser = new xml2js.Parser({
      explicitArray: true,
      ignoreAttrs: false,
      mergeAttrs: true,
    });

    return parser.parseStringPromise(xml);
  }

  private extractSAMLResponse(parsed: any, config: SAMLConfig): SAMLResponse {
    const response = parsed['saml2p:Response']?.[0] || parsed['samlp:Response']?.[0];
    if (!response) {
      throw new Error('Invalid SAML response format');
    }

    const assertion = response['saml2:Assertion']?.[0] || response['saml:Assertion']?.[0];
    if (!assertion) {
      throw new Error('No assertion found in SAML response');
    }

    const conditions = assertion['saml2:Conditions']?.[0] || assertion['saml:Conditions']?.[0];
    const subject = assertion['saml2:Subject']?.[0] || assertion['saml:Subject']?.[0];
    const attributes = assertion['saml2:AttributeStatement']?.[0]?.['saml2:Attribute'] || 
                    assertion['saml:AttributeStatement']?.[0]?.['saml:Attribute'];

    const nameId = subject?.['saml2:NameID']?.[0] || subject?.['saml:NameID']?.[0];
    const audience = conditions?.['saml2:AudienceRestriction']?.[0]?.['saml2:Audience']?.[0] ||
                   conditions?.['saml:AudienceRestriction']?.[0]?.['saml:Audience']?.[0];

    const attributeMap: Record<string, string[]> = {};
    if (attributes) {
      attributes.forEach((attr: any) => {
        const name = attr.Name || attr.name;
        const values = attr['saml2:AttributeValue'] || attr['saml:AttributeValue'] || [];
        attributeMap[name] = Array.isArray(values) ? values.map((v: any) => v._ || v) : [values._ || values];
      });
    }

    const notBefore = conditions?.NotBefore ? new Date(conditions.NotBefore) : undefined;
    const notOnOrAfter = conditions?.NotOnOrAfter ? new Date(conditions.NotOnOrAfter) : undefined;

    const signatureValid = this.validateSignature(response, config);
    const conditionsValid = this.validateConditions(notBefore, notOnOrAfter, audience, config);

    return {
      id: response.ID || response.id,
      issuer: response.Issuer?.[0]?._ || response['saml2:Issuer']?.[0]?._,
      nameId: nameId?._ || nameId,
      nameIdFormat: nameId?.Format || nameId?.format,
      attributes: attributeMap,
      conditions: {
        notBefore,
        notOnOrAfter,
      },
      audience: Array.isArray(audience) ? audience[0] : audience,
      assertionId: assertion.ID || assertion.id,
      signatureValid,
      conditionsValid,
    };
  }

  private validateSignature(response: any, config: SAMLConfig): boolean {
    if (!config.wantAssertionsSigned) {
      return true;
    }

    const signature = response.Signature?.[0];
    if (!signature) {
      return false;
    }

    try {
      const cert = config.cert.replace(/-----BEGIN CERTIFICATE-----/g, '')
                               .replace(/-----END CERTIFICATE-----/g, '')
                               .replace(/\s/g, '');

      const signedInfo = signature['SignedInfo']?.[0];
      const signatureValue = signature['SignatureValue']?.[0]?._;

      if (!signedInfo || !signatureValue) {
        return false;
      }

      const verify = crypto.createVerify('RSA-SHA256');
      verify.update(this.canonicalizeXML(signedInfo));
      
      return verify.verify(cert, Buffer.from(signatureValue, 'base64'));
    } catch (error) {
      this.logger.error('Signature validation failed:', error);
      return false;
    }
  }

  private validateConditions(
    notBefore?: Date,
    notOnOrAfter?: Date,
    audience?: string,
    config?: SAMLConfig
  ): boolean {
    const now = new Date();

    if (notBefore && now < notBefore) {
      return false;
    }

    if (notOnOrAfter && now >= notOnOrAfter) {
      return false;
    }

    if (config?.issuer && audience && audience !== config.issuer) {
      return false;
    }

    return true;
  }

  private canonicalizeXML(xml: any): string {
    if (typeof xml === 'string') {
      return xml;
    }

    if (Array.isArray(xml)) {
      return xml.map(child => this.canonicalizeXML(child)).join('');
    }

    if (typeof xml === 'object' && xml !== null) {
      let result = '';
      for (const [key, value] of Object.entries(xml)) {
        if (key.startsWith('@') || key === '_') continue;
        result += `<${key}>`;
        result += this.canonicalizeXML(value);
        result += `</${key}>`;
      }
      return result;
    }

    return String(xml);
  }

  extractUser(response: SAMLResponse): SAMLUser {
    const email = response.attributes['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress']?.[0] ||
                  response.attributes['email']?.[0] ||
                  response.nameId;

    const name = response.attributes['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name']?.[0] ||
                 response.attributes['name']?.[0];

    const firstName = response.attributes['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname']?.[0] ||
                    response.attributes['firstName']?.[0];

    const lastName = response.attributes['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname']?.[0] ||
                   response.attributes['lastName']?.[0];

    const sessionIndex = response.attributes['SessionIndex']?.[0];

    return {
      id: response.nameId || response.id,
      email,
      name,
      firstName,
      lastName,
      attributes: response.attributes,
      sessionIndex,
    };
  }

  generateMetadata(providerId: string = 'default'): string {
    const config = this.configs.get(providerId);
    if (!config) {
      throw new Error(`SAML provider ${providerId} not configured`);
    }

    const metadata = `
      <md:EntityDescriptor 
        xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata"
        entityID="${config.issuer}">
        <md:SPSSODescriptor 
          protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"
          AuthnRequestsSigned="false"
          WantAssertionsSigned="${config.wantAssertionsSigned}">
          <md:KeyDescriptor use="signing">
            <ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
              <ds:X509Data>
                <ds:X509Certificate>${config.cert.replace(/-----BEGIN CERTIFICATE-----/g, '').replace(/-----END CERTIFICATE-----/g, '').replace(/\s/g, '')}</ds:X509Certificate>
              </ds:X509Data>
            </ds:KeyInfo>
          </md:KeyDescriptor>
          <md:AssertionConsumerService 
            Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"
            Location="${config.issuer}/auth/saml/acs"
            index="1" />
          <md:AssertionConsumerService 
            Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"
            Location="${config.issuer}/auth/saml/acs"
            index="2" />
        </md:SPSSODescriptor>
      </md:EntityDescriptor>
    `;

    return metadata.trim();
  }

  async fetchMetadata(metadataUrl: string): Promise<SAMLConfig> {
    try {
      const response = await fetch(metadataUrl);
      const xml = await response.text();
      const parsed = await this.parseXML(xml);

      const entityDescriptor = parsed['md:EntityDescriptor']?.[0];
      const spSsoDescriptor = entityDescriptor?.['md:SPSSODescriptor']?.[0];
      const keyDescriptor = spSsoDescriptor?.['md:KeyDescriptor']?.[0];
      const cert = keyDescriptor?.['ds:KeyInfo']?.[0]?.['ds:X509Data']?.[0]?.['ds:X509Certificate']?.[0];

      const acsServices = spSsoDescriptor?.['md:AssertionConsumerService'] || [];
      const acsLocation = acsServices.find((service: any) => 
        service.Binding === 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST'
      )?.Location;

      return {
        entryPoint: '',
        issuer: entityDescriptor?.entityID || '',
        cert: cert ? `-----BEGIN CERTIFICATE-----\n${cert}\n-----END CERTIFICATE-----` : '',
        signatureAlgorithm: 'rsa-sha256',
        digestAlgorithm: 'sha256',
        wantAssertionsSigned: spSsoDescriptor?.WantAssertionsSigned === 'true',
      };
    } catch (error) {
      this.logger.error('Failed to fetch SAML metadata:', error);
      throw error;
    }
  }

  getProviderConfig(providerId: string = 'default'): SAMLConfig | null {
    return this.configs.get(providerId) || null;
  }

  getSupportedProviders(): string[] {
    return Array.from(this.configs.keys()).filter(id => {
      const config = this.configs.get(id);
      return config && config.entryPoint && config.issuer && config.cert;
    });
  }

  isProviderConfigured(providerId: string = 'default'): boolean {
    const config = this.configs.get(providerId);
    return !!(config && config.entryPoint && config.issuer && config.cert);
  }

  clearExpiredRequests(): void {
    const now = Date.now();
    for (const [id, request] of this.requests) {
      const age = now - request.timestamp.getTime();
      if (age > 30 * 60 * 1000) {
        this.requests.delete(id);
      }
    }
  }

  getRequestInfo(id: string): { timestamp: Date; relayState?: string } | null {
    return this.requests.get(id) || null;
  }

  validateRequestId(id: string): boolean {
    const request = this.requests.get(id);
    if (!request) {
      return false;
    }

    const age = Date.now() - request.timestamp.getTime();
    return age <= 30 * 60 * 1000;
  }
}
