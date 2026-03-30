import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { randomBytes } from 'crypto';

export enum OAuth2Provider {
  GOOGLE = 'google',
  GITHUB = 'github',
  FACEBOOK = 'facebook',
  MICROSOFT = 'microsoft',
  LINKEDIN = 'linkedin',
  TWITTER = 'twitter',
}

export interface OAuth2Config {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scope: string[];
  authorizationUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  responseType?: string;
  grantType?: string;
}

export interface OAuth2TokenResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
}

export interface OAuth2UserInfo {
  id: string;
  email?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  provider: OAuth2Provider;
  raw?: any;
}

export interface OAuth2State {
  state: string;
  provider: OAuth2Provider;
  redirectUri?: string;
  createdAt: Date;
}

@Injectable()
export class OAuth2ProviderService {
  private readonly logger = new Logger(OAuth2ProviderService.name);
  private readonly configs: Map<OAuth2Provider, OAuth2Config> = new Map();
  private readonly states: Map<string, OAuth2State> = new Map();

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {
    this.initializeConfigs();
  }

  private initializeConfigs(): void {
    this.configs.set(OAuth2Provider.GOOGLE, {
      clientId: this.configService.get<string>('GOOGLE_CLIENT_ID'),
      clientSecret: this.configService.get<string>('GOOGLE_CLIENT_SECRET'),
      redirectUri: this.configService.get<string>('GOOGLE_REDIRECT_URI'),
      scope: ['openid', 'email', 'profile'],
      authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      userInfoUrl: 'https://www.googleapis.com/oauth2/v2/userinfo',
    });

    this.configs.set(OAuth2Provider.GITHUB, {
      clientId: this.configService.get<string>('GITHUB_CLIENT_ID'),
      clientSecret: this.configService.get<string>('GITHUB_CLIENT_SECRET'),
      redirectUri: this.configService.get<string>('GITHUB_REDIRECT_URI'),
      scope: ['user:email'],
      authorizationUrl: 'https://github.com/login/oauth/authorize',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      userInfoUrl: 'https://api.github.com/user',
    });

    this.configs.set(OAuth2Provider.FACEBOOK, {
      clientId: this.configService.get<string>('FACEBOOK_CLIENT_ID'),
      clientSecret: this.configService.get<string>('FACEBOOK_CLIENT_SECRET'),
      redirectUri: this.configService.get<string>('FACEBOOK_REDIRECT_URI'),
      scope: ['email', 'public_profile'],
      authorizationUrl: 'https://www.facebook.com/v18.0/dialog/oauth',
      tokenUrl: 'https://graph.facebook.com/v18.0/oauth/access_token',
      userInfoUrl: 'https://graph.facebook.com/me?fields=id,name,email,first_name,last_name,picture',
    });

    this.configs.set(OAuth2Provider.MICROSOFT, {
      clientId: this.configService.get<string>('MICROSOFT_CLIENT_ID'),
      clientSecret: this.configService.get<string>('MICROSOFT_CLIENT_SECRET'),
      redirectUri: this.configService.get<string>('MICROSOFT_REDIRECT_URI'),
      scope: ['openid', 'email', 'profile'],
      authorizationUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      userInfoUrl: 'https://graph.microsoft.com/v1.0/me',
    });

    this.configs.set(OAuth2Provider.LINKEDIN, {
      clientId: this.configService.get<string>('LINKEDIN_CLIENT_ID'),
      clientSecret: this.configService.get<string>('LINKEDIN_CLIENT_SECRET'),
      redirectUri: this.configService.get<string>('LINKEDIN_REDIRECT_URI'),
      scope: ['openid', 'profile', 'email'],
      authorizationUrl: 'https://www.linkedin.com/oauth/v2/authorization',
      tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
      userInfoUrl: 'https://api.linkedin.com/v2/people/~:(id,firstName,lastName,emailAddress,profilePicture(displayImage~:playableStreams))',
    });

    this.configs.set(OAuth2Provider.TWITTER, {
      clientId: this.configService.get<string>('TWITTER_CLIENT_ID'),
      clientSecret: this.configService.get<string>('TWITTER_CLIENT_SECRET'),
      redirectUri: this.configService.get<string>('TWITTER_REDIRECT_URI'),
      scope: ['tweet.read', 'users.read', 'offline.access'],
      authorizationUrl: 'https://twitter.com/i/oauth2/authorize',
      tokenUrl: 'https://api.twitter.com/2/oauth2/token',
      userInfoUrl: 'https://api.twitter.com/2/users/me',
      responseType: 'code',
      grantType: 'authorization_code',
    });
  }

  getAuthorizationUrl(provider: OAuth2Provider, redirectUri?: string): string {
    const config = this.configs.get(provider);
    if (!config) {
      throw new Error(`OAuth2 provider ${provider} not configured`);
    }

    const state = this.generateState(provider, redirectUri);
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: redirectUri || config.redirectUri,
      scope: config.scope.join(' '),
      response_type: config.responseType || 'code',
      state: state,
      access_type: 'offline',
      prompt: 'consent',
    });

    const url = `${config.authorizationUrl}?${params.toString()}`;
    this.logger.log(`Generated authorization URL for ${provider}`);
    return url;
  }

  private generateState(provider: OAuth2Provider, redirectUri?: string): string {
    const state = randomBytes(32).toString('hex');
    this.states.set(state, {
      state,
      provider,
      redirectUri,
      createdAt: new Date(),
    });

    setTimeout(() => {
      this.states.delete(state);
    }, 10 * 60 * 1000);

    return state;
  }

  async exchangeCodeForToken(
    provider: OAuth2Provider,
    code: string,
    state: string,
    redirectUri?: string
  ): Promise<OAuth2TokenResponse> {
    const storedState = this.states.get(state);
    if (!storedState || storedState.provider !== provider) {
      throw new Error('Invalid or expired state');
    }

    const config = this.configs.get(provider);
    if (!config) {
      throw new Error(`OAuth2 provider ${provider} not configured`);
    }

    try {
      const response = await this.httpService.axiosRef.post<OAuth2TokenResponse>(
        config.tokenUrl,
        new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          code: code,
          redirect_uri: redirectUri || storedState.redirectUri || config.redirectUri,
          grant_type: config.grantType || 'authorization_code',
        }).toString(),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'application/json',
          },
        }
      );

      this.states.delete(state);
      this.logger.log(`Successfully exchanged code for token with ${provider}`);
      return response.data;
    } catch (error) {
      this.logger.error(`Failed to exchange code for token with ${provider}:`, error);
      throw error;
    }
  }

  async getUserInfo(provider: OAuth2Provider, accessToken: string): Promise<OAuth2UserInfo> {
    const config = this.configs.get(provider);
    if (!config) {
      throw new Error(`OAuth2 provider ${provider} not configured`);
    }

    try {
      const response = await this.httpService.axiosRef.get(config.userInfoUrl, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json',
        },
      });

      const userInfo = this.normalizeUserInfo(provider, response.data);
      this.logger.log(`Successfully retrieved user info from ${provider}`);
      return userInfo;
    } catch (error) {
      this.logger.error(`Failed to retrieve user info from ${provider}:`, error);
      throw error;
    }
  }

  private normalizeUserInfo(provider: OAuth2Provider, data: any): OAuth2UserInfo {
    const baseInfo = {
      provider,
      raw: data,
    };

    switch (provider) {
      case OAuth2Provider.GOOGLE:
        return {
          ...baseInfo,
          id: data.id,
          email: data.email,
          name: data.name,
          firstName: data.given_name,
          lastName: data.family_name,
          avatar: data.picture,
        };

      case OAuth2Provider.GITHUB:
        return {
          ...baseInfo,
          id: data.id.toString(),
          email: data.email,
          name: data.name,
          avatar: data.avatar_url,
        };

      case OAuth2Provider.FACEBOOK:
        return {
          ...baseInfo,
          id: data.id,
          email: data.email,
          name: data.name,
          firstName: data.first_name,
          lastName: data.last_name,
          avatar: data.picture?.data?.url,
        };

      case OAuth2Provider.MICROSOFT:
        return {
          ...baseInfo,
          id: data.id,
          email: data.mail || data.userPrincipalName,
          name: data.displayName,
          firstName: data.givenName,
          lastName: data.surname,
        };

      case OAuth2Provider.LINKEDIN:
        return {
          ...baseInfo,
          id: data.id,
          firstName: data.firstName?.localized?.en_US,
          lastName: data.lastName?.localized?.en_US,
          avatar: data.profilePicture?.displayImage?.elements?.[0]?.identifiers?.[0]?.identifier,
        };

      case OAuth2Provider.TWITTER:
        return {
          ...baseInfo,
          id: data.data?.id,
          name: data.data?.name,
          avatar: data.data?.profile_image_url,
        };

      default:
        return {
          ...baseInfo,
          id: data.id || data.sub,
          email: data.email,
          name: data.name,
        };
    }
  }

  async refreshToken(provider: OAuth2Provider, refreshToken: string): Promise<OAuth2TokenResponse> {
    const config = this.configs.get(provider);
    if (!config) {
      throw new Error(`OAuth2 provider ${provider} not configured`);
    }

    try {
      const response = await this.httpService.axiosRef.post<OAuth2TokenResponse>(
        config.tokenUrl,
        new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'application/json',
          },
        }
      );

      this.logger.log(`Successfully refreshed token for ${provider}`);
      return response.data;
    } catch (error) {
      this.logger.error(`Failed to refresh token for ${provider}:`, error);
      throw error;
    }
  }

  async revokeToken(provider: OAuth2Provider, accessToken: string): Promise<void> {
    const config = this.configs.get(provider);
    if (!config) {
      throw new Error(`OAuth2 provider ${provider} not configured`);
    }

    try {
      let revokeUrl: string;

      switch (provider) {
        case OAuth2Provider.GOOGLE:
          revokeUrl = 'https://oauth2.googleapis.com/revoke';
          break;
        case OAuth2Provider.GITHUB:
          revokeUrl = 'https://api.github.com/applications/' + config.clientId + '/token';
          break;
        case OAuth2Provider.MICROSOFT:
          revokeUrl = 'https://login.microsoftonline.com/common/oauth2/v2.0/logout';
          break;
        default:
          this.logger.warn(`Token revocation not implemented for ${provider}`);
          return;
      }

      await this.httpService.axiosRef.post(
        revokeUrl,
        provider === OAuth2Provider.GITHUB
          ? { access_token: accessToken }
          : new URLSearchParams({ token: accessToken }).toString(),
        {
          headers: {
            'Content-Type': provider === OAuth2Provider.GITHUB ? 'application/json' : 'application/x-www-form-urlencoded',
            'Authorization': provider === OAuth2Provider.GITHUB
              ? 'Basic ' + Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')
              : undefined,
          },
        }
      );

      this.logger.log(`Successfully revoked token for ${provider}`);
    } catch (error) {
      this.logger.error(`Failed to revoke token for ${provider}:`, error);
      throw error;
    }
  }

  validateState(state: string): OAuth2State | null {
    const storedState = this.states.get(state);
    if (!storedState) {
      return null;
    }

    const age = Date.now() - storedState.createdAt.getTime();
    if (age > 10 * 60 * 1000) {
      this.states.delete(state);
      return null;
    }

    return storedState;
  }

  getSupportedProviders(): OAuth2Provider[] {
    return Array.from(this.configs.keys()).filter(provider => {
      const config = this.configs.get(provider);
      return config && config.clientId && config.clientSecret;
    });
  }

  isProviderConfigured(provider: OAuth2Provider): boolean {
    const config = this.configs.get(provider);
    return !!(config && config.clientId && config.clientSecret);
  }

  getProviderConfig(provider: OAuth2Provider): Partial<OAuth2Config> | null {
    const config = this.configs.get(provider);
    if (!config) {
      return null;
    }

    return {
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      scope: config.scope,
      authorizationUrl: config.authorizationUrl,
    };
  }

  clearExpiredStates(): void {
    const now = Date.now();
    for (const [state, stateData] of this.states) {
      const age = now - stateData.createdAt.getTime();
      if (age > 10 * 60 * 1000) {
        this.states.delete(state);
      }
    }
  }

  getStateInfo(state: string): OAuth2State | null {
    return this.states.get(state) || null;
  }

  async validateToken(provider: OAuth2Provider, accessToken: string): Promise<boolean> {
    try {
      await this.getUserInfo(provider, accessToken);
      return true;
    } catch (error) {
      this.logger.warn(`Token validation failed for ${provider}:`, error);
      return false;
    }
  }

  getProviderDisplayName(provider: OAuth2Provider): string {
    const displayNames = {
      [OAuth2Provider.GOOGLE]: 'Google',
      [OAuth2Provider.GITHUB]: 'GitHub',
      [OAuth2Provider.FACEBOOK]: 'Facebook',
      [OAuth2Provider.MICROSOFT]: 'Microsoft',
      [OAuth2Provider.LINKEDIN]: 'LinkedIn',
      [OAuth2Provider.TWITTER]: 'Twitter',
    };

    return displayNames[provider] || provider;
  }
}
