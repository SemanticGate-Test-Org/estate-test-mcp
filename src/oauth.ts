import {
  createDurableObjectLoginSecurity,
  createDurableObjectOAuthGrantState,
  createMcpAuthorizationServer,
  defineOAuthInstanceConfig,
  type KitAuthorizationEnv,
  type KitGrantProps,
} from '@semanticgate/mcp-kit/oauth';
import {
  authorizedTokenProps,
  createDurableObjectAnonymousBudget,
  createDurableObjectAuthorizationState,
  createInstanceRoleAuthorityResolver,
  createMcpHandler,
  createMcpKitDurableObject,
  type AuthFront,
  type KitDurableObjectNamespace,
  type KitDurableObjectState,
  type KitMcpTool,
  type KitPrincipalIdentity,
  type NonClientMcpHandlerConfig,
} from '@semanticgate/mcp-kit/runtime';
import { isRevoked, type AuditSink } from '@semanticgate/mcp-kit/effects';

export const stampToolName = 'estate_stamp';
export const instance = { id: 'proof-mcp', tier: 'dev', displayName: 'TEST Estate MCP' } as const;
const scope = { projectId: instance.id, tier: instance.tier };
const budgets = { windowSeconds: 3600, recipient: 20, client: 100, ip: 100, global: 200, resendSeconds: 30, lockoutSeconds: 900 };

interface MailConfig {
  EMAIL: { send: (message: unknown) => Promise<void> };
  MAIL_FROM: string;
  MAIL_RECIPIENT: string;
  MCP_HOST: string;
}

interface Bindings {
  DB: D1Database;
  KIT_DO: KitDurableObjectNamespace;
  OAUTH_AUTH_EPOCH: string;
}

export type Env = Pick<Bindings, 'DB' | 'KIT_DO'> & Partial<MailConfig & KitAuthorizationEnv & Pick<Bindings, 'OAUTH_AUTH_EPOCH'>>;
export type ActiveEnv = Bindings & MailConfig & KitAuthorizationEnv & { KIT_STORE: KVNamespace };

const namespace = (env: ActiveEnv) => env.KIT_DO;
const audit: AuditSink = {
  async write({ tool, status, argsHash, ts }) {
    console.info({ event: 'mcp_audit', tool, status, argsHash, ts });
  },
};

function oauthConfig(env: MailConfig) {
  const principal = { kind: 'verified-email', key: env.MAIL_RECIPIENT.trim().toLowerCase() } as const;
  return defineOAuthInstanceConfig({
    instance,
    endpoint: { host: env.MCP_HOST },
    authorization: {
      login: {
        mode: 'email-code',
        allowedEmails: [principal.key],
        sender: { adapter: 'estate-email', binding: 'EMAIL', from: env.MAIL_FROM, fromName: instance.displayName },
        budgets,
      },
      rolePolicy: {
        revision: '1',
        roles: { reader: { tools: { [stampToolName]: 'read-only' }, resources: [], prompts: [], effects: ['read'], accounts: [] } },
        bindings: [{ ...principal, role: 'reader' }],
      },
      capabilityCatalogue: [stampToolName],
      featureCeiling: [stampToolName],
      principals: [{ ...principal, featureGroups: [stampToolName] }],
      cimd: { enabled: true, policy: 'allow-any-valid-document' },
      dynamicClientRegistration: false,
      defaultClientClass: 'public',
    },
    oauth: { pkce: 'S256', resourcePath: '/mcp', remoteRedirectMatch: 'exact', rfc8252LoopbackPorts: true },
  });
}

export class OAuthState {
  readonly #inner;

  constructor(state: KitDurableObjectState, env: ActiveEnv) {
    const State = createMcpKitDurableObject<ActiveEnv>({ config: oauthConfig(env) });
    this.#inner = new State(state, env);
  }

  fetch(request: Request) { return this.#inner.fetch(request); }
  alarm() { return this.#inner.alarm(); }
}

export function createOAuth(env: ActiveEnv, tool: KitMcpTool<NonClientMcpHandlerConfig>) {
  const config = oauthConfig(env);
  const [principal] = config.authorization.principals;
  const authFront: AuthFront<ActiveEnv, KitPrincipalIdentity> = {
    async authenticate(_request, _env, context) {
      const grant = authorizedTokenProps(context) as KitGrantProps | undefined;
      if (grant?.projectId !== scope.projectId || grant.tier !== scope.tier ||
          grant.verifiedEmail !== principal.key || grant.principalKey !== principal.key) return null;
      return {
        authFront: 'oauth', principal: { kind: 'verified-email', key: principal.key },
        subject: principal.key, verifiedEmail: principal.key, oauthGrant: grant,
      };
    },
  };
  const authorityResolver = createInstanceRoleAuthorityResolver<ActiveEnv, KitPrincipalIdentity>({
    async resolveAuthority({ principal: identity, env: bindings }) {
      return await isRevoked(bindings.KIT_STORE, scope, identity.principal.key) ? null : identity.oauthGrant ?? null;
    },
  }, { policy: config.authorization.rolePolicy });
  const handler = createMcpHandler<ActiveEnv, NonClientMcpHandlerConfig>({
    config: {
      instance, principals: [principal], authFront: 'oauth',
      resourcePath: config.oauth.resourcePath, credentialDestinationOrigins: [],
    },
    tools: [tool],
    authFront,
    authorityResolver,
    resolveAudit: () => audit,
    resolveHostname: async () => [],
  });
  return createMcpAuthorizationServer<ActiveEnv>({
    config,
    apiHandler: handler,
    authorizationState: createDurableObjectAuthorizationState(namespace, scope),
    grantState: createDurableObjectOAuthGrantState(namespace, { ...scope, epoch: env.OAUTH_AUTH_EPOCH }),
    anonymousBudget: createDurableObjectAnonymousBudget(namespace, scope, {
      '/authorize': budgets,
      '/token': budgets,
      '/authorize/otp': budgets,
    }),
    loginSecurity: createDurableObjectLoginSecurity(namespace, scope, budgets),
    loginAudit: audit,
    isLoginRevoked: (email, bindings) => isRevoked(bindings.KIT_STORE, scope, email),
    getClientSecret: () => undefined,
  });
}
