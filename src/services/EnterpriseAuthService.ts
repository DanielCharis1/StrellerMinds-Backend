import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { OAuth2ProviderService, OAuth2Provider } from '../auth/OAuth2Provider';
import { SAMLProviderService, SAMLUser } from '../auth/SAMLProvider';
import { SocialAuthService, SocialAuthProvider } from '../auth/SocialAuth';

export enum EnterpriseAuthProvider {
  SAML = 'saml',
  OAUTH2 = 'oauth2',
  LDAP = 'ldap',
  SOCIAL = 'social',
  CUSTOM = 'custom',
}

export interface EnterpriseAuthConfig {
  provider: EnterpriseAuthProvider;
  domain: string;
  enabled: boolean;
  config: any;
  metadata?: any;
}

export interface EnterpriseUser {
  id: string;
  email: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  department?: string;
  title?: string;
  manager?: string;
  groups?: string[];
  roles?: string[];
  provider: EnterpriseAuthProvider;
  providerId: string;
  domain: string;
  ssoEnabled: boolean;
  mfaEnabled?: boolean;
  lastLogin?: Date;
  attributes?: Record<string, any>;
}

export interface EnterpriseAuthResult {
  success: boolean;
  user?: EnterpriseUser;
  error?: string;
  requiresMFA?: boolean;
  requiresApproval?: boolean;
  sessionToken?: string;
}

export interface LDAPConfig {
  url: string;
  baseDN: string;
  bindDN: string;
  bindCredentials: string;
  userSearchBase: string;
  userSearchFilter: string;
  groupSearchBase?: string;
  groupSearchFilter?: string;
  attributes: string[];
  secure: boolean;
  port?: number;
}

@Injectable()
export class EnterpriseAuthService {
  private readonly logger = new Logger(EnterpriseAuthService.name);
  private readonly configs: Map<string, EnterpriseAuthConfig> = new Map();
  private readonly userSessions: Map<string, EnterpriseUser> = new Map();

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly oauth2Provider: OAuth2ProviderService,
    private readonly samlProvider: SAMLProviderService,
    private readonly socialAuth: SocialAuthService,
  ) {
    this.initializeConfigs();
  }

  private initializeConfigs(): void {
    const enterpriseDomains = this.configService.get<string>('ENTERPRISE_DOMAINS', '').split(',');
    
    enterpriseDomains.forEach(domain => {
      const domainName = domain.trim();
      if (domainName) {
        this.configs.set(domainName, {
          provider: EnterpriseAuthProvider.SAML,
          domain: domainName,
          enabled: true,
          config: this.getSAMLConfig(domainName),
        });
      }
    });

    const ldapDomain = this.configService.get<string>('LDAP_DOMAIN');
    if (ldapDomain) {
      this.configs.set(ldapDomain, {
        provider: EnterpriseAuthProvider.LDAP,
        domain: ldapDomain,
        enabled: this.configService.get<boolean>('LDAP_ENABLED', false),
        config: this.getLDAPConfig(),
      });
    }

    const customProviders = this.configService.get<string>('CUSTOM_ENTERPRISE_PROVIDERS', '').split(',');
    customProviders.forEach(provider => {
      const providerName = provider.trim();
      if (providerName) {
        this.configs.set(providerName, {
          provider: EnterpriseAuthProvider.CUSTOM,
          domain: providerName,
          enabled: true,
          config: this.getCustomProviderConfig(providerName),
        });
      }
    });
  }

  private getSAMLConfig(domain: string): any {
    return {
      entryPoint: this.configService.get<string>(`SAML_${domain.toUpperCase()}_ENTRY_POINT`),
      issuer: this.configService.get<string>(`SAML_${domain.toUpperCase()}_ISSUER`),
      cert: this.configService.get<string>(`SAML_${domain.toUpperCase()}_CERT`),
      privateKey: this.configService.get<string>(`SAML_${domain.toUpperCase()}_PRIVATE_KEY`),
    };
  }

  private getLDAPConfig(): LDAPConfig {
    return {
      url: this.configService.get<string>('LDAP_URL', ''),
      baseDN: this.configService.get<string>('LDAP_BASE_DN', ''),
      bindDN: this.configService.get<string>('LDAP_BIND_DN', ''),
      bindCredentials: this.configService.get<string>('LDAP_BIND_CREDENTIALS', ''),
      userSearchBase: this.configService.get<string>('LDAP_USER_SEARCH_BASE', ''),
      userSearchFilter: this.configService.get<string>('LDAP_USER_SEARCH_FILTER', '(uid={username})'),
      groupSearchBase: this.configService.get<string>('LDAP_GROUP_SEARCH_BASE'),
      groupSearchFilter: this.configService.get<string>('LDAP_GROUP_SEARCH_FILTER'),
      attributes: ['uid', 'cn', 'mail', 'sn', 'givenName', 'department', 'title'],
      secure: this.configService.get<boolean>('LDAP_SECURE', true),
      port: this.configService.get<number>('LDAP_PORT', 636),
    };
  }

  private getCustomProviderConfig(providerName: string): any {
    return {
      endpoint: this.configService.get<string>(`CUSTOM_${providerName.toUpperCase()}_ENDPOINT`),
      apiKey: this.configService.get<string>(`CUSTOM_${providerName.toUpperCase()}_API_KEY`),
      secret: this.configService.get<string>(`CUSTOM_${providerName.toUpperCase()}_SECRET`),
    };
  }

  async authenticate(
    domain: string,
    credentials: any,
    provider?: EnterpriseAuthProvider
  ): Promise<EnterpriseAuthResult> {
    const config = this.configs.get(domain);
    if (!config || !config.enabled) {
      return {
        success: false,
        error: `Domain ${domain} is not configured or disabled`,
      };
    }

    const authProvider = provider || config.provider;

    try {
      switch (authProvider) {
        case EnterpriseAuthProvider.SAML:
          return await this.authenticateWithSAML(domain, credentials);
        case EnterpriseAuthProvider.OAUTH2:
          return await this.authenticateWithOAuth2(domain, credentials);
        case EnterpriseAuthProvider.LDAP:
          return await this.authenticateWithLDAP(domain, credentials);
        case EnterpriseAuthProvider.SOCIAL:
          return await this.authenticateWithSocial(domain, credentials);
        case EnterpriseAuthProvider.CUSTOM:
          return await this.authenticateWithCustom(domain, credentials);
        default:
          return {
            success: false,
            error: `Unsupported authentication provider: ${authProvider}`,
          };
      }
    } catch (error) {
      this.logger.error(`Authentication failed for domain ${domain}:`, error);
      return {
        success: false,
        error: error.message || 'Authentication failed',
      };
    }
  }

  private async authenticateWithSAML(
    domain: string,
    credentials: { samlResponse: string; relayState?: string }
  ): Promise<EnterpriseAuthResult> {
    try {
      const samlResponse = await this.samlProvider.processResponse(
        credentials.samlResponse,
        credentials.relayState,
        domain
      );

      if (!samlResponse.signatureValid || !samlResponse.conditionsValid) {
        return {
          success: false,
          error: 'Invalid SAML response',
        };
      }

      const samlUser = this.samlProvider.extractUser(samlResponse);
      const enterpriseUser = this.convertSAMLToEnterpriseUser(samlUser, domain);

      const sessionToken = this.generateSessionToken(enterpriseUser);
      this.userSessions.set(sessionToken, enterpriseUser);

      this.logger.log(`SAML authentication successful for ${enterpriseUser.email} in domain ${domain}`);

      return {
        success: true,
        user: enterpriseUser,
        sessionToken,
      };
    } catch (error) {
      return {
        success: false,
        error: `SAML authentication failed: ${error.message}`,
      };
    }
  }

  private async authenticateWithOAuth2(
    domain: string,
    credentials: { code: string; state: string; provider: OAuth2Provider }
  ): Promise<EnterpriseAuthResult> {
    try {
      const tokenResponse = await this.oauth2Provider.exchangeCodeForToken(
        credentials.provider,
        credentials.code,
        credentials.state
      );

      const userInfo = await this.oauth2Provider.getUserInfo(
        credentials.provider,
        tokenResponse.access_token
      );

      const enterpriseUser = this.convertOAuth2ToEnterpriseUser(userInfo, domain);
      const sessionToken = this.generateSessionToken(enterpriseUser);
      this.userSessions.set(sessionToken, enterpriseUser);

      this.logger.log(`OAuth2 authentication successful for ${enterpriseUser.email} in domain ${domain}`);

      return {
        success: true,
        user: enterpriseUser,
        sessionToken,
      };
    } catch (error) {
      return {
        success: false,
        error: `OAuth2 authentication failed: ${error.message}`,
      };
    }
  }

  private async authenticateWithLDAP(
    domain: string,
    credentials: { username: string; password: string }
  ): Promise<EnterpriseAuthResult> {
    try {
      const ldapConfig = this.configs.get(domain)?.config as LDAPConfig;
      if (!ldapConfig) {
        throw new Error('LDAP configuration not found');
      }

      const ldapUser = await this.authenticateLDAPUser(ldapConfig, credentials);
      const enterpriseUser = this.convertLDAPToEnterpriseUser(ldapUser, domain);
      const sessionToken = this.generateSessionToken(enterpriseUser);
      this.userSessions.set(sessionToken, enterpriseUser);

      this.logger.log(`LDAP authentication successful for ${enterpriseUser.email} in domain ${domain}`);

      return {
        success: true,
        user: enterpriseUser,
        sessionToken,
      };
    } catch (error) {
      return {
        success: false,
        error: `LDAP authentication failed: ${error.message}`,
      };
    }
  }

  private async authenticateLDAPUser(
    config: LDAPConfig,
    credentials: { username: string; password: string }
  ): Promise<any> {
    try {
      const ldap = await import('ldapjs');
      const client = ldap.createClient({
        url: config.secure ? `ldaps://${config.url}:${config.port}` : `ldap://${config.url}:${config.port}`,
      });

      return new Promise((resolve, reject) => {
        client.bind(config.bindDN, config.bindCredentials, (bindErr) => {
          if (bindErr) {
            reject(new Error(`LDAP bind failed: ${bindErr.message}`));
            return;
          }

          const searchFilter = config.userSearchFilter.replace('{username}', credentials.username);
          
          client.search(
            config.userSearchBase,
            {
              filter: searchFilter,
              scope: 'sub',
              attributes: config.attributes,
            },
            (searchErr, searchRes) => {
              if (searchErr) {
                reject(new Error(`LDAP search failed: ${searchErr.message}`));
                return;
              }

              const entries: any[] = [];
              
              searchRes.on('searchEntry', (entry) => {
                entries.push(entry.object);
              });

              searchRes.on('end', () => {
                if (entries.length === 0) {
                  reject(new Error('User not found'));
                  return;
                }

                const userDN = entries[0].dn;
                
                client.bind(userDN, credentials.password, (authErr) => {
                  if (authErr) {
                    reject(new Error('Invalid credentials'));
                    return;
                  }

                  resolve(entries[0]);
                });
              });

              searchRes.on('error', (searchErr) => {
                reject(new Error(`LDAP search error: ${searchErr.message}`));
              });
            }
          );
        });
      });
    } catch (error) {
      if (error.message.includes('ldapjs')) {
        throw new Error('LDAP library not available. Please install ldapjs package.');
      }
      throw error;
    }
  }

  private async authenticateWithSocial(
    domain: string,
    credentials: { provider: SocialAuthProvider; code: string; state: string }
  ): Promise<EnterpriseAuthResult> {
    try {
      const socialResult = await this.socialAuth.authenticateWithOAuth2(
        credentials.provider,
        credentials.code,
        credentials.state
      );

      if (!socialResult.success || !socialResult.profile) {
        return {
          success: false,
          error: socialResult.error || 'Social authentication failed',
        };
      }

      const enterpriseUser = this.convertSocialToEnterpriseUser(socialResult.profile, domain);
      const sessionToken = this.generateSessionToken(enterpriseUser);
      this.userSessions.set(sessionToken, enterpriseUser);

      this.logger.log(`Social authentication successful for ${enterpriseUser.email} in domain ${domain}`);

      return {
        success: true,
        user: enterpriseUser,
        sessionToken,
      };
    } catch (error) {
      return {
        success: false,
        error: `Social authentication failed: ${error.message}`,
      };
    }
  }

  private async authenticateWithCustom(
    domain: string,
    credentials: any
  ): Promise<EnterpriseAuthResult> {
    try {
      const config = this.configs.get(domain)?.config;
      if (!config || !config.endpoint) {
        throw new Error('Custom provider configuration not found');
      }

      const response = await this.httpService.axiosRef.post(
        config.endpoint,
        {
          ...credentials,
          domain,
          apiKey: config.apiKey,
        },
        {
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${config.secret}`,
          },
        }
      );

      const userData = response.data;
      const enterpriseUser = this.convertCustomToEnterpriseUser(userData, domain);
      const sessionToken = this.generateSessionToken(enterpriseUser);
      this.userSessions.set(sessionToken, enterpriseUser);

      this.logger.log(`Custom authentication successful for ${enterpriseUser.email} in domain ${domain}`);

      return {
        success: true,
        user: enterpriseUser,
        sessionToken,
      };
    } catch (error) {
      return {
        success: false,
        error: `Custom authentication failed: ${error.message}`,
      };
    }
  }

  private convertSAMLToEnterpriseUser(samlUser: SAMLUser, domain: string): EnterpriseUser {
    return {
      id: samlUser.id,
      email: samlUser.email || samlUser.id,
      name: samlUser.name,
      firstName: samlUser.firstName,
      lastName: samlUser.lastName,
      provider: EnterpriseAuthProvider.SAML,
      providerId: samlUser.id,
      domain,
      ssoEnabled: true,
      attributes: samlUser.attributes,
    };
  }

  private convertOAuth2ToEnterpriseUser(userInfo: any, domain: string): EnterpriseUser {
    return {
      id: userInfo.id,
      email: userInfo.email || userInfo.id,
      name: userInfo.name,
      firstName: userInfo.firstName,
      lastName: userInfo.lastName,
      provider: EnterpriseAuthProvider.OAUTH2,
      providerId: userInfo.id,
      domain,
      ssoEnabled: true,
      attributes: userInfo.raw,
    };
  }

  private convertLDAPToEnterpriseUser(ldapUser: any, domain: string): EnterpriseUser {
    return {
      id: ldapUser.uid || ldapUser.cn,
      email: ldapUser.mail,
      name: ldapUser.cn,
      firstName: ldapUser.givenName,
      lastName: ldapUser.sn,
      department: ldapUser.department,
      title: ldapUser.title,
      provider: EnterpriseAuthProvider.LDAP,
      providerId: ldapUser.uid || ldapUser.cn,
      domain,
      ssoEnabled: true,
      attributes: ldapUser,
    };
  }

  private convertSocialToEnterpriseUser(socialProfile: any, domain: string): EnterpriseUser {
    return {
      id: socialProfile.id,
      email: socialProfile.email || socialProfile.id,
      name: socialProfile.name,
      firstName: socialProfile.firstName,
      lastName: socialProfile.lastName,
      provider: EnterpriseAuthProvider.SOCIAL,
      providerId: socialProfile.id,
      domain,
      ssoEnabled: true,
      attributes: socialProfile.raw,
    };
  }

  private convertCustomToEnterpriseUser(userData: any, domain: string): EnterpriseUser {
    return {
      id: userData.id || userData.userId,
      email: userData.email,
      name: userData.name,
      firstName: userData.firstName,
      lastName: userData.lastName,
      department: userData.department,
      title: userData.title,
      groups: userData.groups,
      roles: userData.roles,
      provider: EnterpriseAuthProvider.CUSTOM,
      providerId: userData.id || userData.userId,
      domain,
      ssoEnabled: true,
      attributes: userData,
    };
  }

  private generateSessionToken(user: EnterpriseUser): string {
    const tokenData = {
      userId: user.id,
      domain: user.domain,
      provider: user.provider,
      timestamp: Date.now(),
    };

    return Buffer.from(JSON.stringify(tokenData)).toString('base64');
  }

  validateSessionToken(sessionToken: string): EnterpriseUser | null {
    try {
      const tokenData = JSON.parse(Buffer.from(sessionToken, 'base64').toString());
      const user = this.userSessions.get(sessionToken);
      
      if (!user) {
        return null;
      }

      const age = Date.now() - tokenData.timestamp;
      const maxAge = 8 * 60 * 60 * 1000;

      if (age > maxAge) {
        this.userSessions.delete(sessionToken);
        return null;
      }

      return user;
    } catch (error) {
      return null;
    }
  }

  async refreshSession(sessionToken: string): Promise<string | null> {
    const user = this.validateSessionToken(sessionToken);
    if (!user) {
      return null;
    }

    const newSessionToken = this.generateSessionToken(user);
    this.userSessions.delete(sessionToken);
    this.userSessions.set(newSessionToken, user);

    return newSessionToken;
  }

  revokeSession(sessionToken: string): void {
    this.userSessions.delete(sessionToken);
    this.logger.log(`Session revoked for token ${sessionToken}`);
  }

  async getAuthorizationUrl(domain: string, provider?: EnterpriseAuthProvider): Promise<string> {
    const config = this.configs.get(domain);
    if (!config || !config.enabled) {
      throw new Error(`Domain ${domain} is not configured or disabled`);
    }

    const authProvider = provider || config.provider;

    switch (authProvider) {
      case EnterpriseAuthProvider.SAML:
        const samlRequest = this.samlProvider.createAuthRequest(domain);
        return `${samlRequest.destination}?SAMLRequest=${encodeURIComponent(samlRequest.request)}&RelayState=${encodeURIComponent(samlRequest.relayState || '')}`;
      
      case EnterpriseAuthProvider.OAUTH2:
        const oauth2Provider = this.configService.get<OAuth2Provider>(`${domain.toUpperCase()}_OAUTH2_PROVIDER`);
        if (oauth2Provider) {
          return this.oauth2Provider.getAuthorizationUrl(oauth2Provider);
        }
        throw new Error('OAuth2 provider not configured for this domain');
      
      case EnterpriseAuthProvider.SOCIAL:
        const socialProvider = this.configService.get<SocialAuthProvider>(`${domain.toUpperCase()}_SOCIAL_PROVIDER`);
        if (socialProvider) {
          return this.socialAuth.getAuthorizationUrl(socialProvider);
        }
        throw new Error('Social provider not configured for this domain');
      
      default:
        throw new Error(`Authorization URL generation not supported for provider ${authProvider}`);
    }
  }

  getDomainConfig(domain: string): EnterpriseAuthConfig | null {
    return this.configs.get(domain) || null;
  }

  getSupportedDomains(): string[] {
    return Array.from(this.configs.entries())
      .filter(([_, config]) => config.enabled)
      .map(([domain, _]) => domain);
  }

  isDomainSupported(domain: string): boolean {
    const config = this.configs.get(domain);
    return !!(config && config.enabled);
  }

  async getDomainMetadata(domain: string): Promise<any> {
    const config = this.configs.get(domain);
    if (!config) {
      throw new Error(`Domain ${domain} not configured`);
    }

    switch (config.provider) {
      case EnterpriseAuthProvider.SAML:
        return this.samlProvider.generateMetadata(domain);
      
      default:
        return {
          domain,
          provider: config.provider,
          enabled: config.enabled,
        };
    }
  }

  async syncUserGroups(user: EnterpriseUser): Promise<string[]> {
    try {
      const config = this.configs.get(user.domain);
      if (!config || config.provider !== EnterpriseAuthProvider.LDAP) {
        return user.groups || [];
      }

      const ldapConfig = config.config as LDAPConfig;
      if (!ldapConfig.groupSearchBase || !ldapConfig.groupSearchFilter) {
        return user.groups || [];
      }

      const ldap = await import('ldapjs');
      const client = ldap.createClient({
        url: ldapConfig.secure ? `ldaps://${ldapConfig.url}:${ldapConfig.port}` : `ldap://${ldapConfig.url}:${ldapConfig.port}`,
      });

      return new Promise((resolve, reject) => {
        client.bind(ldapConfig.bindDN, ldapConfig.bindCredentials, (bindErr) => {
          if (bindErr) {
            reject(new Error(`LDAP bind failed: ${bindErr.message}`));
            return;
          }

          const searchFilter = ldapConfig.groupSearchFilter.replace('{username}', user.id);
          
          client.search(
            ldapConfig.groupSearchBase,
            {
              filter: searchFilter,
              scope: 'sub',
              attributes: ['cn'],
            },
            (searchErr, searchRes) => {
              if (searchErr) {
                reject(new Error(`LDAP group search failed: ${searchErr.message}`));
                return;
              }

              const groups: string[] = [];
              
              searchRes.on('searchEntry', (entry) => {
                groups.push(entry.object.cn);
              });

              searchRes.on('end', () => {
                resolve(groups);
              });

              searchRes.on('error', (searchErr) => {
                reject(new Error(`LDAP group search error: ${searchErr.message}`));
              });
            }
          );
        });
      });
    } catch (error) {
      this.logger.warn(`Failed to sync user groups for ${user.email}:`, error);
      return user.groups || [];
    }
  }

  getSessionMetrics(): {
    activeSessions: number;
    sessionsByDomain: Record<string, number>;
    sessionsByProvider: Record<EnterpriseAuthProvider, number>;
  } {
    const sessionsByDomain: Record<string, number> = {};
    const sessionsByProvider: Record<EnterpriseAuthProvider, number> = {} as any;

    for (const user of this.userSessions.values()) {
      sessionsByDomain[user.domain] = (sessionsByDomain[user.domain] || 0) + 1;
      sessionsByProvider[user.provider] = (sessionsByProvider[user.provider] || 0) + 1;
    }

    return {
      activeSessions: this.userSessions.size,
      sessionsByDomain,
      sessionsByProvider,
    };
  }
}
