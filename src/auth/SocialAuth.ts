import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { OAuth2ProviderService, OAuth2Provider, OAuth2UserInfo } from './OAuth2Provider';

export enum SocialAuthProvider {
  GOOGLE = 'google',
  FACEBOOK = 'facebook',
  TWITTER = 'twitter',
  LINKEDIN = 'linkedin',
  GITHUB = 'github',
  APPLE = 'apple',
  MICROSOFT = 'microsoft',
  INSTAGRAM = 'instagram',
  DISCORD = 'discord',
  SLACK = 'slack',
}

export interface SocialAuthProfile {
  id: string;
  provider: SocialAuthProvider;
  email?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  avatar?: string;
  bio?: string;
  location?: string;
  website?: string;
  verified?: boolean;
  followers?: number;
  following?: number;
  raw?: any;
}

export interface SocialAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scope: string[];
  enabled: boolean;
}

export interface SocialAuthResult {
  success: boolean;
  profile?: SocialAuthProfile;
  error?: string;
  requiresEmailVerification?: boolean;
}

@Injectable()
export class SocialAuthService {
  private readonly logger = new Logger(SocialAuthService.name);
  private readonly configs: Map<SocialAuthProvider, SocialAuthConfig> = new Map();

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly oauth2Provider: OAuth2ProviderService,
  ) {
    this.initializeConfigs();
  }

  private initializeConfigs(): void {
    this.configs.set(SocialAuthProvider.GOOGLE, {
      clientId: this.configService.get<string>('GOOGLE_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('GOOGLE_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('GOOGLE_REDIRECT_URI', ''),
      scope: ['openid', 'email', 'profile'],
      enabled: this.configService.get<boolean>('GOOGLE_SOCIAL_ENABLED', true),
    });

    this.configs.set(SocialAuthProvider.FACEBOOK, {
      clientId: this.configService.get<string>('FACEBOOK_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('FACEBOOK_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('FACEBOOK_REDIRECT_URI', ''),
      scope: ['email', 'public_profile'],
      enabled: this.configService.get<boolean>('FACEBOOK_SOCIAL_ENABLED', true),
    });

    this.configs.set(SocialAuthProvider.TWITTER, {
      clientId: this.configService.get<string>('TWITTER_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('TWITTER_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('TWITTER_REDIRECT_URI', ''),
      scope: ['tweet.read', 'users.read'],
      enabled: this.configService.get<boolean>('TWITTER_SOCIAL_ENABLED', false),
    });

    this.configs.set(SocialAuthProvider.LINKEDIN, {
      clientId: this.configService.get<string>('LINKEDIN_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('LINKEDIN_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('LINKEDIN_REDIRECT_URI', ''),
      scope: ['openid', 'profile', 'email'],
      enabled: this.configService.get<boolean>('LINKEDIN_SOCIAL_ENABLED', false),
    });

    this.configs.set(SocialAuthProvider.GITHUB, {
      clientId: this.configService.get<string>('GITHUB_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('GITHUB_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('GITHUB_REDIRECT_URI', ''),
      scope: ['user:email'],
      enabled: this.configService.get<boolean>('GITHUB_SOCIAL_ENABLED', true),
    });

    this.configs.set(SocialAuthProvider.APPLE, {
      clientId: this.configService.get<string>('APPLE_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('APPLE_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('APPLE_REDIRECT_URI', ''),
      scope: ['name', 'email'],
      enabled: this.configService.get<boolean>('APPLE_SOCIAL_ENABLED', false),
    });

    this.configs.set(SocialAuthProvider.MICROSOFT, {
      clientId: this.configService.get<string>('MICROSOFT_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('MICROSOFT_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('MICROSOFT_REDIRECT_URI', ''),
      scope: ['openid', 'email', 'profile'],
      enabled: this.configService.get<boolean>('MICROSOFT_SOCIAL_ENABLED', false),
    });

    this.configs.set(SocialAuthProvider.INSTAGRAM, {
      clientId: this.configService.get<string>('INSTAGRAM_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('INSTAGRAM_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('INSTAGRAM_REDIRECT_URI', ''),
      scope: ['user_profile', 'user_media'],
      enabled: this.configService.get<boolean>('INSTAGRAM_SOCIAL_ENABLED', false),
    });

    this.configs.set(SocialAuthProvider.DISCORD, {
      clientId: this.configService.get<string>('DISCORD_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('DISCORD_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('DISCORD_REDIRECT_URI', ''),
      scope: ['identify', 'email'],
      enabled: this.configService.get<boolean>('DISCORD_SOCIAL_ENABLED', false),
    });

    this.configs.set(SocialAuthProvider.SLACK, {
      clientId: this.configService.get<string>('SLACK_CLIENT_ID', ''),
      clientSecret: this.configService.get<string>('SLACK_CLIENT_SECRET', ''),
      redirectUri: this.configService.get<string>('SLACK_REDIRECT_URI', ''),
      scope: ['openid', 'profile', 'email'],
      enabled: this.configService.get<boolean>('SLACK_SOCIAL_ENABLED', false),
    });
  }

  async authenticateWithOAuth2(
    provider: SocialAuthProvider,
    code: string,
    state: string
  ): Promise<SocialAuthResult> {
    try {
      const config = this.configs.get(provider);
      if (!config || !config.enabled) {
        return {
          success: false,
          error: `Provider ${provider} is not configured or disabled`,
        };
      }

      const oauth2Provider = this.mapToOAuth2Provider(provider);
      if (!oauth2Provider) {
        return {
          success: false,
          error: `OAuth2 mapping not found for ${provider}`,
        };
      }

      const tokenResponse = await this.oauth2Provider.exchangeCodeForToken(
        oauth2Provider,
        code,
        state,
        config.redirectUri
      );

      const userInfo = await this.oauth2Provider.getUserInfo(
        oauth2Provider,
        tokenResponse.access_token
      );

      const profile = this.normalizeSocialProfile(provider, userInfo);

      this.logger.log(`Successfully authenticated user with ${provider}`);
      return {
        success: true,
        profile,
        requiresEmailVerification: !profile.email,
      };
    } catch (error) {
      this.logger.error(`Authentication failed for ${provider}:`, error);
      return {
        success: false,
        error: error.message || 'Authentication failed',
      };
    }
  }

  async authenticateWithCustomProvider(
    provider: SocialAuthProvider,
    accessToken: string
  ): Promise<SocialAuthResult> {
    try {
      switch (provider) {
        case SocialAuthProvider.INSTAGRAM:
          return await this.authenticateInstagram(accessToken);
        case SocialAuthProvider.DISCORD:
          return await this.authenticateDiscord(accessToken);
        case SocialAuthProvider.SLACK:
          return await this.authenticateSlack(accessToken);
        case SocialAuthProvider.APPLE:
          return await this.authenticateApple(accessToken);
        default:
          return {
            success: false,
            error: `Custom authentication not implemented for ${provider}`,
          };
      }
    } catch (error) {
      this.logger.error(`Custom authentication failed for ${provider}:`, error);
      return {
        success: false,
        error: error.message || 'Authentication failed',
      };
    }
  }

  private async authenticateInstagram(accessToken: string): Promise<SocialAuthResult> {
    try {
      const response = await this.httpService.axiosRef.get('https://graph.instagram.com/me', {
        params: {
          fields: 'id,username,account_type,media_count',
          access_token: accessToken,
        },
      });

      const data = response.data;
      const profile: SocialAuthProfile = {
        id: data.id,
        provider: SocialAuthProvider.INSTAGRAM,
        username: data.username,
        raw: data,
      };

      return {
        success: true,
        profile,
        requiresEmailVerification: true,
      };
    } catch (error) {
      throw new Error(`Instagram authentication failed: ${error.message}`);
    }
  }

  private async authenticateDiscord(accessToken: string): Promise<SocialAuthResult> {
    try {
      const response = await this.httpService.axiosRef.get('https://discord.com/api/users/@me', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const data = response.data;
      const profile: SocialAuthProfile = {
        id: data.id,
        provider: SocialAuthProvider.DISCORD,
        email: data.email,
        name: data.username,
        username: data.username,
        avatar: data.avatar ? `https://cdn.discordapp.com/avatars/${data.id}/${data.avatar}.png` : undefined,
        verified: data.verified,
        raw: data,
      };

      return {
        success: true,
        profile,
        requiresEmailVerification: !data.email,
      };
    } catch (error) {
      throw new Error(`Discord authentication failed: ${error.message}`);
    }
  }

  private async authenticateSlack(accessToken: string): Promise<SocialAuthResult> {
    try {
      const response = await this.httpService.axiosRef.get('https://slack.com/api/users.identity', {
        params: {
          token: accessToken,
        },
      });

      const data = response.data;
      if (!data.ok) {
        throw new Error(data.error || 'Slack API error');
      }

      const profile: SocialAuthProfile = {
        id: data.user.id,
        provider: SocialAuthProvider.SLACK,
        email: data.user.email,
        name: data.user.name,
        firstName: data.user.first_name,
        lastName: data.user.last_name,
        username: data.user.name,
        avatar: data.user.image_512,
        verified: data.user.email_verified,
        raw: data,
      };

      return {
        success: true,
        profile,
        requiresEmailVerification: !data.user.email_verified,
      };
    } catch (error) {
      throw new Error(`Slack authentication failed: ${error.message}`);
    }
  }

  private async authenticateApple(accessToken: string): Promise<SocialAuthResult> {
    try {
      const response = await this.httpService.axiosRef.get('https://appleid.apple.com/auth/verify', {
        data: {
          access_token: accessToken,
        },
      });

      const data = response.data;
      const profile: SocialAuthProfile = {
        id: data.sub,
        provider: SocialAuthProvider.APPLE,
        email: data.email,
        verified: true,
        raw: data,
      };

      return {
        success: true,
        profile,
        requiresEmailVerification: !data.email,
      };
    } catch (error) {
      throw new Error(`Apple authentication failed: ${error.message}`);
    }
  }

  private mapToOAuth2Provider(provider: SocialAuthProvider): OAuth2Provider | null {
    const mapping: Record<SocialAuthProvider, OAuth2Provider | null> = {
      [SocialAuthProvider.GOOGLE]: OAuth2Provider.GOOGLE,
      [SocialAuthProvider.FACEBOOK]: OAuth2Provider.FACEBOOK,
      [SocialAuthProvider.TWITTER]: OAuth2Provider.TWITTER,
      [SocialAuthProvider.LINKEDIN]: OAuth2Provider.LINKEDIN,
      [SocialAuthProvider.GITHUB]: OAuth2Provider.GITHUB,
      [SocialAuthProvider.MICROSOFT]: OAuth2Provider.MICROSOFT,
      [SocialAuthProvider.APPLE]: null,
      [SocialAuthProvider.INSTAGRAM]: null,
      [SocialAuthProvider.DISCORD]: null,
      [SocialAuthProvider.SLACK]: null,
    };

    return mapping[provider];
  }

  private normalizeSocialProfile(
    provider: SocialAuthProvider,
    userInfo: OAuth2UserInfo
  ): SocialAuthProfile {
    return {
      id: userInfo.id,
      provider,
      email: userInfo.email,
      name: userInfo.name,
      firstName: userInfo.firstName,
      lastName: userInfo.lastName,
      avatar: userInfo.avatar,
      raw: userInfo.raw,
    };
  }

  getAuthorizationUrl(provider: SocialAuthProvider, redirectUri?: string): string {
    const config = this.configs.get(provider);
    if (!config || !config.enabled) {
      throw new Error(`Provider ${provider} is not configured or disabled`);
    }

    const oauth2Provider = this.mapToOAuth2Provider(provider);
    if (oauth2Provider) {
      return this.oauth2Provider.getAuthorizationUrl(oauth2Provider, redirectUri || config.redirectUri);
    }

    throw new Error(`Authorization URL generation not implemented for ${provider}`);
  }

  getEnabledProviders(): SocialAuthProvider[] {
    return Array.from(this.configs.entries())
      .filter(([_, config]) => config.enabled)
      .map(([provider, _]) => provider);
  }

  isProviderEnabled(provider: SocialAuthProvider): boolean {
    const config = this.configs.get(provider);
    return !!(config && config.enabled);
  }

  getProviderConfig(provider: SocialAuthProvider): Partial<SocialAuthConfig> | null {
    const config = this.configs.get(provider);
    if (!config) {
      return null;
    }

    return {
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      scope: config.scope,
      enabled: config.enabled,
    };
  }

  getProviderDisplayName(provider: SocialAuthProvider): string {
    const displayNames: Record<SocialAuthProvider, string> = {
      [SocialAuthProvider.GOOGLE]: 'Google',
      [SocialAuthProvider.FACEBOOK]: 'Facebook',
      [SocialAuthProvider.TWITTER]: 'Twitter',
      [SocialAuthProvider.LINKEDIN]: 'LinkedIn',
      [SocialAuthProvider.GITHUB]: 'GitHub',
      [SocialAuthProvider.APPLE]: 'Apple',
      [SocialAuthProvider.MICROSOFT]: 'Microsoft',
      [SocialAuthProvider.INSTAGRAM]: 'Instagram',
      [SocialAuthProvider.DISCORD]: 'Discord',
      [SocialAuthProvider.SLACK]: 'Slack',
    };

    return displayNames[provider] || provider;
  }

  async validateToken(provider: SocialAuthProvider, accessToken: string): Promise<boolean> {
    try {
      const oauth2Provider = this.mapToOAuth2Provider(provider);
      if (oauth2Provider) {
        return await this.oauth2Provider.validateToken(oauth2Provider, accessToken);
      }

      switch (provider) {
        case SocialAuthProvider.DISCORD:
          await this.httpService.axiosRef.get('https://discord.com/api/users/@me', {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          return true;

        case SocialAuthProvider.SLACK:
          const response = await this.httpService.axiosRef.get('https://slack.com/api/auth.test', {
            params: { token: accessToken },
          });
          return response.data.ok;

        default:
          return false;
      }
    } catch (error) {
      this.logger.warn(`Token validation failed for ${provider}:`, error);
      return false;
    }
  }

  async revokeToken(provider: SocialAuthProvider, accessToken: string): Promise<void> {
    try {
      const oauth2Provider = this.mapToOAuth2Provider(provider);
      if (oauth2Provider) {
        await this.oauth2Provider.revokeToken(oauth2Provider, accessToken);
        return;
      }

      switch (provider) {
        case SocialAuthProvider.DISCORD:
          await this.httpService.axiosRef.post('https://discord.com/api/oauth2/token/revoke', 
            `token=${accessToken}&client_id=${this.configs.get(provider)?.clientId}`,
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
          );
          break;

        default:
          this.logger.warn(`Token revocation not implemented for ${provider}`);
      }
    } catch (error) {
      this.logger.error(`Failed to revoke token for ${provider}:`, error);
      throw error;
    }
  }

  async enrichProfile(provider: SocialAuthProvider, profile: SocialAuthProfile): Promise<SocialAuthProfile> {
    try {
      switch (provider) {
        case SocialAuthProvider.GITHUB:
          return await this.enrichGitHubProfile(profile);
        case SocialAuthProvider.LINKEDIN:
          return await this.enrichLinkedInProfile(profile);
        case SocialAuthProvider.TWITTER:
          return await this.enrichTwitterProfile(profile);
        default:
          return profile;
      }
    } catch (error) {
      this.logger.warn(`Failed to enrich profile for ${provider}:`, error);
      return profile;
    }
  }

  private async enrichGitHubProfile(profile: SocialAuthProfile): Promise<SocialAuthProfile> {
    try {
      const response = await this.httpService.axiosRef.get(`https://api.github.com/user/${profile.id}`);
      const data = response.data;

      return {
        ...profile,
        bio: data.bio,
        location: data.location,
        website: data.blog,
        followers: data.followers,
        following: data.following,
        raw: { ...profile.raw, enriched: data },
      };
    } catch (error) {
      return profile;
    }
  }

  private async enrichLinkedInProfile(profile: SocialAuthProfile): Promise<SocialAuthProfile> {
    return profile;
  }

  private async enrichTwitterProfile(profile: SocialAuthProfile): Promise<SocialAuthProfile> {
    return profile;
  }

  async getProviderMetrics(): Promise<Record<SocialAuthProvider, {
    enabled: boolean;
    configured: boolean;
    lastUsed?: Date;
  }>> {
    const metrics: Record<SocialAuthProvider, any> = {};

    for (const provider of Object.values(SocialAuthProvider)) {
      metrics[provider] = {
        enabled: this.isProviderEnabled(provider),
        configured: !!this.configs.get(provider)?.clientId,
      };
    }

    return metrics;
  }
}
