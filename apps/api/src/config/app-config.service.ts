import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hkdfSync } from 'node:crypto';
import { type CoachGatewaySettings, coachGatewaySettings } from './coach-gateway.env';
import { type Env } from './env.schema';

/**
 * Accès typé et centralisé à la configuration validée.
 * Aucun module ne doit lire `process.env` directement.
 */
@Injectable()
export class AppConfigService {
  private gatewaySettings?: CoachGatewaySettings;

  constructor(private readonly config: ConfigService<Env, true>) {}

  get nodeEnv(): Env['NODE_ENV'] {
    return this.config.get('NODE_ENV', { infer: true });
  }

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }

  get port(): number {
    return this.config.get('PORT', { infer: true });
  }

  get databaseUrl(): string {
    return this.config.get('DATABASE_URL', { infer: true });
  }

  get redisUrl(): string {
    return this.config.get('REDIS_URL', { infer: true });
  }

  get corsOrigins(): string[] {
    return this.csv(this.config.get('CORS_ORIGINS', { infer: true }));
  }

  get logLevel(): Env['LOG_LEVEL'] {
    return this.config.get('LOG_LEVEL', { infer: true });
  }

  get trustProxyHops(): number {
    return this.config.get('TRUST_PROXY_HOPS', { infer: true });
  }

  get rateLimitTtlSeconds(): number {
    return this.config.get('RATE_LIMIT_TTL_SECONDS', { infer: true });
  }

  get rateLimitMaxRequests(): number {
    return this.config.get('RATE_LIMIT_MAX_REQUESTS', { infer: true });
  }

  get swaggerEnabled(): boolean {
    return !this.isProduction && (this.config.get('SWAGGER_ENABLED', { infer: true }) ?? true);
  }

  get metricsToken(): string | undefined {
    return this.config.get('METRICS_TOKEN', { infer: true });
  }

  get presenceWindowSeconds(): number {
    return this.config.get('PRESENCE_WINDOW_SECONDS', { infer: true });
  }

  /** Flux en direct de la console (ADR 0018) : la recette seulement. */
  get liveTrafficEnabled(): boolean {
    return this.config.get('LIVE_TRAFFIC_ENABLED', { infer: true });
  }

  // ── Authentification ────────────────────────────────────────────────────

  get jwtAccessSecret(): string {
    return this.config.get('JWT_ACCESS_SECRET', { infer: true });
  }

  /**
   * Clé des EMPREINTES de journal (`logFingerprint`), dérivée par HKDF sous
   * une étiquette propre : une même clé ne sert jamais à deux usages. Elle ne
   * sort jamais du serveur ; sans elle, une empreinte ne se vérifie contre
   * aucune adresse candidate.
   *
   * Source : `LOG_FINGERPRINT_SECRET`, qui survit à une rotation du secret
   * JWT. Absente, le secret JWT (les empreintes d'avant la clé dédiée) :
   * poser la clé change donc les empreintes une fois, puis plus jamais.
   */
  get logFingerprintKey(): Buffer {
    const secret =
      this.config.get('LOG_FINGERPRINT_SECRET', { infer: true }) ?? this.jwtAccessSecret;
    return Buffer.from(hkdfSync('sha256', secret, '', 'carlys/empreinte-de-journal', 32));
  }

  get jwtAccessTtlSeconds(): number {
    return this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
  }

  get jwtIssuer(): string {
    return this.config.get('JWT_ISSUER', { infer: true });
  }

  get jwtAudience(): string {
    return this.config.get('JWT_AUDIENCE', { infer: true });
  }

  get refreshTokenTtlDays(): number {
    return this.config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true });
  }

  get accountPurgeDays(): number {
    return this.config.get('CARLYS_ACCOUNT_PURGE_DAYS', { infer: true });
  }

  get maxLoginAttempts(): number {
    return this.config.get('AUTH_MAX_LOGIN_ATTEMPTS', { infer: true });
  }

  get lockoutMinutes(): number {
    return this.config.get('AUTH_LOCKOUT_MINUTES', { infer: true });
  }

  get argon2Options(): { memoryCost: number; timeCost: number; parallelism: number } {
    return {
      memoryCost: this.config.get('ARGON2_MEMORY_KIB', { infer: true }),
      timeCost: this.config.get('ARGON2_TIME_COST', { infer: true }),
      parallelism: this.config.get('ARGON2_PARALLELISM', { infer: true }),
    };
  }

  get emailVerificationTtlHours(): number {
    return this.config.get('EMAIL_VERIFICATION_TTL_HOURS', { infer: true });
  }

  get passwordResetTtlMinutes(): number {
    return this.config.get('PASSWORD_RESET_TTL_MINUTES', { infer: true });
  }

  // ── Abonnements ────────────────────────────────────────────────────────

  get stripeWebhookSecret(): string | undefined {
    return this.config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
  }

  get revenueCatWebhookSecret(): string | undefined {
    return this.config.get('REVENUECAT_WEBHOOK_SECRET', { infer: true });
  }

  get subscriptionCurrency(): string {
    return this.config.get('SUBSCRIPTION_CURRENCY', { infer: true });
  }

  get subscriptionMonthlyCents(): number {
    return this.config.get('SUBSCRIPTION_MONTHLY_CENTS', { infer: true });
  }

  get subscriptionYearlyCents(): number {
    return this.config.get('SUBSCRIPTION_YEARLY_CENTS', { infer: true });
  }

  get subscriptionTrialDays(): number {
    return this.config.get('SUBSCRIPTION_TRIAL_DAYS', { infer: true });
  }

  get stripeSecretKey(): string | undefined {
    return this.config.get('STRIPE_SECRET_KEY', { infer: true });
  }

  get stripePriceMonthly(): string | undefined {
    return this.config.get('STRIPE_PRICE_MONTHLY', { infer: true });
  }

  get stripePriceYearly(): string | undefined {
    return this.config.get('STRIPE_PRICE_YEARLY', { infer: true });
  }

  get revenueCatProductMonthly(): string | undefined {
    return this.config.get('REVENUECAT_PRODUCT_MONTHLY', { infer: true });
  }

  get revenueCatProductYearly(): string | undefined {
    return this.config.get('REVENUECAT_PRODUCT_YEARLY', { infer: true });
  }

  // ── Notifications push ─────────────────────────────────────────────────

  get firebaseServiceAccountJson(): string | undefined {
    return this.config.get('FIREBASE_SERVICE_ACCOUNT_JSON', { infer: true });
  }

  /** Audiences Google acceptées — vide : connexion Google non activée (503). */
  get googleOauthClientIds(): string[] {
    return this.csv(this.config.get('GOOGLE_OAUTH_CLIENT_IDS', { infer: true }));
  }

  /** Audiences Apple acceptées — vide : connexion Apple non activée (503). */
  get appleOauthAudiences(): string[] {
    return this.csv(this.config.get('APPLE_OAUTH_AUDIENCES', { infer: true }));
  }

  private csv(value: string | undefined): string[] {
    return (value ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }

  // ── Coach IA ───────────────────────────────────────────────────────────

  /** Workers et modèles ; `visionModel` absent : scan d'assiette désactivé. */
  get coachProvider(): { baseUrl?: string; apiKey?: string; model?: string; visionModel?: string } {
    return {
      baseUrl: this.config.get('COACH_API_BASE_URL', { infer: true }),
      apiKey: this.config.get('COACH_API_KEY', { infer: true }),
      model: this.config.get('COACH_MODEL', { infer: true }),
      visionModel: this.config.get('COACH_VISION_MODEL', { infer: true }),
    };
  }

  get coachEnabled(): boolean {
    return this.config.get('COACH_ENABLED', { infer: true });
  }

  /** Quota, file, workers et limites par personne (ADR 0013), lus une fois. */
  get coachGateway(): CoachGatewaySettings {
    return (this.gatewaySettings ??= coachGatewaySettings(this.config));
  }

  // ── Stockage objet ─────────────────────────────────────────────────────

  get s3Endpoint(): string {
    return this.config.get('S3_ENDPOINT', { infer: true });
  }

  get s3Region(): string {
    return this.config.get('S3_REGION', { infer: true });
  }

  get s3Bucket(): string {
    return this.config.get('S3_BUCKET', { infer: true });
  }

  /** Bucket PRIVÉ des données personnelles — jamais lisible sans jeton. */
  get s3PrivateBucket(): string {
    return this.config.get('S3_PRIVATE_BUCKET', { infer: true });
  }

  get s3AccessKeyId(): string {
    return this.config.get('S3_ACCESS_KEY_ID', { infer: true });
  }

  get s3SecretAccessKey(): string {
    return this.config.get('S3_SECRET_ACCESS_KEY', { infer: true });
  }

  get s3PublicBaseUrl(): string {
    return this.config.get('S3_PUBLIC_BASE_URL', { infer: true });
  }

  get s3ForcePathStyle(): boolean {
    return this.config.get('S3_FORCE_PATH_STYLE', { infer: true });
  }

  get mediaMaxUploadBytes(): number {
    return this.config.get('MEDIA_MAX_UPLOAD_BYTES', { infer: true });
  }

  // ── E-mails ────────────────────────────────────────────────────────────

  get smtpHost(): string {
    return this.config.get('SMTP_HOST', { infer: true });
  }

  get smtpPort(): number {
    return this.config.get('SMTP_PORT', { infer: true });
  }

  get smtpUser(): string {
    return this.config.get('SMTP_USER', { infer: true });
  }

  get smtpPassword(): string {
    return this.config.get('SMTP_PASSWORD', { infer: true });
  }

  get smtpSecure(): boolean {
    return this.config.get('SMTP_SECURE', { infer: true });
  }

  get emailFrom(): string {
    return this.config.get('EMAIL_FROM', { infer: true });
  }

  get publicAppUrl(): string {
    return this.config.get('PUBLIC_APP_URL', { infer: true });
  }
}
