// Local orchestration for the whole stack. Prerequisites: Docker running, `pnpm install` at the repo root
// (JS apps share one pnpm workspace, so Aspire must not run per-app installs — hence WithPnpm(install: false)).
//
// Settings (env `ScreenHire__…` or command-line `--ScreenHire:…`):
//   PersistData (default true)  keep Postgres, Azurite and Mailpit data in volumes. Volume names come from Aspire and
//                               include a hash of this AppHost's path, so each git worktree gets its own data.
//   PinPorts    (default true)  stable local URLs; set false (as the integration tests do) for random ports, or
//                               override individual ports with Ports:Api / Ports:Marketing / Ports:Careers / Ports:Dashboard
//                               / Ports:Mailpit (its web UI) / Ports:DevSso. `aspire start --isolated` (what /preview
//                               uses in a worktree) randomises every port, these and the Aspire dashboard's included.
//   Frontends   (default Dev)   Dev: dev servers with hot reload. Built: the output of `pnpm -r build` served as it
//                               ships (the end-to-end tests use it): the dashboard and marketing sites from Caddy
//                               containers (Caddy/*/Caddyfile; the dashboard's sends /v1 to the API), careers from its
//                               own Node server, dist/server/entry.mjs. None: no JS apps at all (the integration tests
//                               use it; only the API, worker and infrastructure start).
//   Demo        (on with Dev)   the local demo's data on Brightwater (the API's DevelopmentDemo): on with Frontends Dev,
//                               off with Built and None, which the test stacks use. The integration tests'
//                               DevelopmentDemoTests turn it on for a stack of their own. With it on, the API is healthy
//                               only once the demo data is in.
//   Distribution:*              job distribution settings, forwarded as they are to the API and the worker so both see
//                               the same boards (ScreenHire.Application DistributionOptions). appsettings.Development.json
//                               turns on the local sandbox board, a fake that must never reach real tenants;
//                               GoogleIndexing:Mode is Off unless set (Local is the fake); in Google mode the key comes
//                               from the secret parameter google-indexing-service-account-key, never from these keys.
//   Verification:Llm:*             the consistency check's model (ScreenHire.Infrastructure LlmOptions), forwarded to the
//                               worker and the API. The worker's and the API's Development settings use the deterministic fake model
//                               (the API tests an organization's own key with it); Provider None turns the check into
//                               "unavailable"; in Anthropic mode the key comes from the secret parameter
//                               anthropic-api-key, never from these keys. Prices:<modelId>:Input and :Output are what the
//                               model costs, in US dollars per million tokens (for the usage ledger's costs; a model with no
//                               entry has an unknown cost and draws no AI credits). What the checks may spend on ScreenHire's
//                               key is the organization's prepaid AI credits (Billing:Credits:*, docs/architecture/ai-usage.md).
//   AiUsage:*                   the daily AI usage sweeps (ScreenHire.Application AiUsageOptions, docs/architecture/ai-usage.md),
//                               forwarded to the API and the worker: Spike:Factor (3), Spike:LookbackDays (14), Spike:MinimumTokens
//                               (100,000) and Spike:MinimumActiveDays (3) are the spike rule; ResumeBatchSize (200) is how many
//                               paused AI checks one message asks again (a full batch sends the next).
//   Webhooks:*                  webhook settings (ScreenHire.Application WebhookOptions), forwarded to the API and the
//                               worker: AllowLoopback (appsettings.Development.json turns it on, so a receiver on this
//                               machine works; never in production), RetryDelays:0..n, DisableAfterFailedDeliveries
//                               and Timeout (how long a receiver may take to answer; the tests shorten all three). The signing key comes from the webhook-signing-key parameter,
//                               never from these keys.
//   DataRequests:*              candidates' requests for a copy of their data or for its erasure (ScreenHire.Application
//                               DataRequestOptions, docs/architecture/data-requests.md), forwarded to the API and the worker:
//                               DueDays, LinkLifetime, LinkCooldown, ExportLifetime, PermitsPerMinute and ExportContainer.
//   Portal:*                    the candidate's own page (ScreenHire.Application PortalOptions, docs/architecture/candidate-portal.md),
//                               forwarded to the API and the worker: LinkLifetime, LinkCooldown, PermitsPerMinute, ReplyBodyMax and
//                               RepliesPerDay.
//   Retention:*                 the daily record retention run (ScreenHire.Application RecordRetentionOptions), forwarded to
//                               the API and the worker: BatchSize, and MinimumMonths (unset), a floor no organization's period
//                               goes under, for decision records some laws keep 3 or 4 years (docs/research/compliance-gap-map.md).
//                               Each organization's period is its own setting, off by default.
//   Tags:*                      Settings, Tags (ScreenHire.Application TagOptions, docs/architecture/tags.md), forwarded to the
//                               API and the worker: BatchSize (200), the applications one rename or delete changes at a time.
//   Notifications:*             how long the bell keeps notifications (ScreenHire.Application NotificationOptions,
//                               docs/architecture/notifications.md), forwarded to the API and the worker: RetentionDays (30).
//   SendingDomainRecheck:*      the daily re-check of each organization's sending domain (ScreenHire.Application
//                               SendingDomainRecheckOptions), forwarded to the API and the worker: ConfirmDelay (1 hour), how long
//                               after a verified domain fails a daily look the second look comes.
//   Auth:SecurityStampInterval  how often a signed-in session checks it was not ended by Sign out everywhere (the API's
//                               AuthOptions; one minute by default, the tests' stacks a second), forwarded to the API
//                               (docs/architecture/sign-in-and-tenancy.md, "Your account").
//   Legal:*                     the addresses of ScreenHire's own Terms of Service (TermsUrl), Privacy Policy (PrivacyUrl) and
//                               Data Processing Agreement (DpaUrl), forwarded to the API (its LegalOptions). The sign-in page's
//                               agreement line links to each one that is set and names only those; none are set here, so
//                               the line is left out (docs/architecture/sign-in-and-tenancy.md).
//   Forms:*                     the form library (the API's FormsOptions, docs/architecture/workflow-engine.md section 7,
//                               Forms), forwarded to the API: EqualityMonitoring:Enabled (default false) offers equality
//                               monitoring forms and their totals in Reports. It waits on a legal review; the test stacks
//                               turn it on.
//   Compliance:*                features for the rules on automated decisions in hiring (docs/research/compliance-gap-map.md),
//                               forwarded to the API and the worker: DecisionRecord:Enabled (default false, the API's
//                               ComplianceOptions) serves an application's decision record (docs/architecture/data-requests.md);
//                               ReviewRequests:Enabled (default false, the API's) lets a candidate ask from their own page for a
//                               person to review a rejection (docs/architecture/candidate-portal.md);
//                               ChangeNotices:Enabled (default false, the worker's ChangeNoticeOptions) puts a notice in the
//                               bell when ScreenHire's checks change (docs/compliance/checks-changelog.md). Each waits on the
//                               owner and counsel; the test stacks turn on the decision record and review requests.
//   Fonts:*                     heading fonts (the API's FontsOptions, docs/architecture/branding.md section 3, ADR-0031),
//                               forwarded to the API: Sandbox:Enabled=true is the local catalogue of a dozen bundled fonts
//                               (appsettings.Development.json and the test stacks turn it on, so nothing needs the
//                               internet); otherwise the API lists Google Fonts through Fontsource, which needs no key.
//                               Container (heading-fonts), CatalogueLifetime and PreviewsPerMinute tune it, and
//                               Fontsource:ApiUrl, FilesUrl and PackageUrl are the addresses it reads.
//   CareersEmbedding:*          the sites allowed to embed the careers pages (the API's CareersEmbeddingOptions,
//                               docs/architecture/careers-widget.md), forwarded to the API: AllowLoopback
//                               (appsettings.Development.json and the test stacks turn it on, so a site on this machine,
//                               http://localhost or http://*.localhost, can be added; never in production, where sites
//                               use https).
//   Slack:*                     Slack (ScreenHire.Application SlackOptions, docs/architecture/slack.md), forwarded to the
//                               API and the worker. Off unless configured: real Slack once ClientId is set and the
//                               slack-client-secret parameter has the app's secret; Sandbox:Enabled=true is the local
//                               sandbox workspace instead (Development only; the test stacks turn it on). The secret
//                               comes from that parameter, never from these keys.
//   Billing:*                   plans, the trial and job limits (ScreenHire.Application BillingOptions,
//                               docs/architecture/billing.md, ADR-0029, ADR-0032), forwarded to the API; the Trial:*, Plans:*,
//                               Ai:*, Credits:*, Sandbox:* and Stripe:* keys, ApiBaseUrl and Timeout go to the worker too, which sends the
//                               trial's reminders and grants, auto-reloads and expires AI credits (and gets both Stripe
//                               parameters, as the API does). Hidden and limiting nothing
//                               unless configured: Stripe once Stripe:Enabled=true and the stripe-secret-key and
//                               stripe-webhook-secret parameters have the account's keys; Sandbox:Enabled=true is the local
//                               fake instead (Development only; the test stacks turn it on). Trial:Days and Trial:Plan set
//                               the free trial. Trial:RemindDaysBefore (a list, default 7 and 1) is the days before it ends
//                               that the Owners are emailed; the day it ends is always reminded, and the bell tells the Owners
//                               for the last 7 days. Plans:<key>:Name, Order, MonthlyPrice, Currency, ActiveJobs, Unlimited and
//                               StripePriceId override the defaults in packages/plans/plans.json, which the marketing pricing
//                               page reads too. Stripe:Tax:Enabled=true makes Checkout calculate tax (Stripe Tax, which needs the
//                               owner's registrations first; off by default) and the Billing page say "plus tax where it
//                               applies"; Stripe:Tax:CollectTaxIds (default true with tax on) also asks a business for its tax
//                               id, and the sandbox's Checkout records both. ApiBaseUrl and Timeout are for a test that
//                               points the Stripe client at a stand-in. The keys come from those parameters, never from
//                               these settings. Ai:* is what AI use on ScreenHire's key costs (an organization's own key costs
//                               it nothing extra): Margin (default packages/plans/ai.json, 0.20) is the share added to the
//                               provider's price, and TrialAllowance (5.00 US dollars) the starting AI credit every organization
//                               gets. Credits:* are the prepaid AI credits (ADR-0032) that AI use on ScreenHire's key draws from:
//                               Amounts (a list, default [10, 25, 50, 100] US dollars from packages/plans/credits.json) the fixed
//                               amounts an Owner can buy, ExpiryMonths (12; empty never) how long a credit lasts, LowBalanceAlert
//                               (5.00) a new organization's low-balance alert. The worker grants, auto-reloads and expires them.
//   Calendar:*                  member calendars for interview scheduling (ScreenHire.Application CalendarOptions,
//                               docs/architecture/interview-scheduling.md), forwarded to the API and the worker. A
//                               provider is on only when both its client id (Google:ClientId, Microsoft:ClientId) and
//                               its secret are set; the secrets come from the google-calendar-client-secret and
//                               microsoft-calendar-client-secret parameters, never from these keys. Sandbox:Enabled=true
//                               is the local sandbox calendar (Development only; appsettings.Development.json and the
//                               test stacks turn it on). Interviews:MinNoticeHours and Interviews:StepMinutes tune
//                               the slots offered.
//   Email:*                     email settings (ScreenHire.Infrastructure EmailOptions, docs/architecture/email.md),
//                               forwarded to the API and the worker. Mailpit sends unless SendGrid:Enabled=true, which
//                               makes the secret parameter sendgrid-api-key required (never from these keys) and sends
//                               through SendGrid; sendgrid-inbound-secret (generated locally; the tests pin it with
//                               --Parameters:sendgrid-inbound-secret) is the password of the inbound webhook;
//                               SendGrid:EventWebhookPublicKey is its signed
//                               event webhook's public key. ReplyDomain is the host replies arrive on. Sandbox:Enabled=true
//                               is the local fake for inbound replies and sending domains (Development only; the test
//                               stacks and appsettings.Development.json turn it on). email-reply-key signs reply addresses
//                               and is generated locally.
//
// Publish mode (`dotnet aspire publish`, docs/operations/deploy.md) builds a different model, AzurePublish.cs: Container Apps,
// a PostgreSQL Flexible Server, Blob Storage and a Key Vault. None of the settings above are read there. Every
// deployment setting is a parameter the deployment supplies (and an empty provider setting leaves that provider
// hidden), so the generated Bicep under infra/ is the same wherever it is generated; the infra CI job checks that.
// Avoid :5173 — Kangentic's own dev server uses it on this machine.
using Aspire.Hosting.Utils;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;

var builder = DistributedApplication.CreateBuilder(args);

// `dotnet aspire publish` builds the Azure model in AzurePublish.cs and nothing below.
if (builder.ExecutionContext.IsPublishMode)
{
    AzurePublish.Build(builder);
    builder.Build().Run();
    return;
}

var settings = builder.Configuration.GetSection("ScreenHire");
var persistData = !bool.TryParse(settings["PersistData"], out var persist) || persist;
var pinPorts = !bool.TryParse(settings["PinPorts"], out var pin) || pin;
var frontends = settings["Frontends"] is not { } frontendsSetting
    ? FrontendMode.Dev
    : Enum.TryParse<FrontendMode>(frontendsSetting, ignoreCase: true, out var mode) && Enum.IsDefined(mode)
        ? mode
        : throw new InvalidOperationException($"ScreenHire:Frontends must be Dev, Built or None, not '{frontendsSetting}'.");
var demo = bool.TryParse(settings["Demo"], out var demoSetting) ? demoSetting : frontends == FrontendMode.Dev;
int? PortFor(string name, int fallback) =>
    !pinPorts ? null : int.TryParse(settings[$"Ports:{name}"], out var port) ? port : fallback;

// pgvector image: near-duplicate answer detection needs the `vector` extension (ADR-0008). The API, the worker, their
// Wolverine agents and the tests each keep their own connection pool, so a burst (the worker assessing every applicant
// at start) went past Postgres's default 100 connections and refused clients; 300 leaves room for all of them.
var postgres = builder.AddPostgres("postgres").WithImage("pgvector/pgvector", "pg17").WithArgs("-c", "max_connections=300");
if (persistData)
{
    postgres.WithDataVolume();
}

// The table owner's connection: the API uses it only to migrate and seed in Development.
var database = postgres.AddDatabase("screenhire");

// The API and worker connect as screenhire_app, a role the tenancy migration creates without table ownership or
// BYPASSRLS, so Postgres row-level security applies to everything they do. The API's Development seed sets this
// password on every start, so a fresh value per run is fine and nothing is persisted.
var appRolePassword = builder.AddParameter(
    "screenhire-app-password", new GenerateParameterDefault { MinLength = 32, Special = false }, secret: true);
var appDatabase = builder.AddConnectionString("screenhire-app", ReferenceExpression.Create(
    $"Host={postgres.Resource.PrimaryEndpoint.Property(EndpointProperty.Host)};Port={postgres.Resource.PrimaryEndpoint.Property(EndpointProperty.Port)};" +
    $"Database={database.Resource.DatabaseName};Username=screenhire_app;Password={appRolePassword}"));

// Azurite locally; Azure Blob Storage in production (ADR-0007).
// Every image in this file is named with its tag, Azurite's and Mailpit's included (the tags their integrations default
// to), because CI pulls them before the tests start: .github/workflows/ci.yml lists the same images, and
// CiWorkflowTests fails when the two lists differ. Bump these tags with the Aspire and Community Toolkit packages.
var storage = builder.AddAzureStorage("storage").RunAsEmulator(emulator =>
{
    emulator.WithImage("azure-storage/azurite", "3.37.0").WithImageRegistry("mcr.microsoft.com");
    if (persistData)
    {
        emulator.WithDataVolume();
    }
});
var blobs = storage.AddBlobs("blobs");

// Mailpit catches every email the stack sends (sign-in links, automation emails); its web UI and HTTP API show them. The
// web UI is pinned like the apps (Ports:Mailpit, default 8025, Mailpit's usual port) so the local guide can link it; SMTP
// stays random, since only the API and worker use it, through Aspire's reference.
var mailpit = builder.AddMailPit("mailpit", httpPort: PortFor("Mailpit", 8025))
    .WithImage("axllent/mailpit", "v1.31.2")
    // Mailpit looks up each SMTP client's reverse DNS by default, which takes ~10 s per connection under Docker Desktop.
    .WithEnvironment("MP_SMTP_DISABLE_RDNS", "true");
if (persistData)
{
    // The demo sends its emails once, on the start that adds its candidates, so they stay with the data they belong to.
    mailpit.WithDataVolume(VolumeNameGenerator.Generate(mailpit, "data"));
}

// The key the API hashes candidates' device fingerprints with, per organization (ScreenHire:Verification:DeviceHashKey).
// Generated locally and kept in the AppHost's user secrets like other generated parameters; production sets its own.
var deviceHashKey = builder.AddParameter(
    "verification-device-hash-key", new GenerateParameterDefault { MinLength = 32, Special = false }, secret: true);

// The API's `http` launch profile only: its `https` profile would add a fixed https://localhost:7080 that nothing uses
// and that collides when two stacks run side by side.
#pragma warning disable CS0618 // AddProject is obsolete in Aspire 17; the legacy model stays (see ScreenHire.AppHost.csproj).
var api = builder.AddProject<Projects.ScreenHire_Api>("api", launchProfileName: "http")
#pragma warning restore CS0618
    .WithEndpoint("http", endpoint => endpoint.Port = PortFor("Api", 5080))
    .WaitFor(database)
    .WithReference(appDatabase)
    .WithReference(mailpit).WaitFor(mailpit)
    .WithReference(blobs).WaitFor(blobs)
    .WithEnvironment("ScreenHire__Verification__DeviceHashKey", deviceHashKey)
    // Kestrel only listens after the Development migrate-and-seed, and with Demo on /health stays unhealthy until the demo
    // data is in, so a healthy API has its schema and its data. Everything that waits for it (worker, frontends, test
    // fixtures) starts after that, not when the process starts.
    .WithHttpHealthCheck("/health");

// Dev SSO: a local mock OpenID Connect provider (navikt/mock-oauth2-server, MIT) with seeded users, so sign-in runs
// with no real provider account. Development only; DevSso/config.json maps each user to the claims it signs in with,
// and DevSso/login.html lists them. The API sees it as any other generic provider (ScreenHire:Auth:Oidc:dev-sso).
if (builder.Environment.IsDevelopment())
{
    // The owner's credentials reach the API only in Development, where it migrates and seeds at startup. Outside
    // Development it holds only the row-level-security-bound application role.
    api.WithReference(database);

    var devSsoSecret = builder.AddParameter(
        "dev-sso-client-secret", new GenerateParameterDefault { MinLength = 24, Special = false }, secret: true);
    var devSso = builder.AddContainer("dev-sso", "navikt/mock-oauth2-server", "6.1.2")
        .WithImageRegistry("ghcr.io")
        .WithHttpEndpoint(port: PortFor("DevSso", 5090), targetPort: 8080)
        .WithEnvironment("SERVER_PORT", "8080")
        .WithEnvironment("JSON_CONFIG", File.ReadAllText(Path.Combine(builder.AppHostDirectory, "DevSso", "config.json")))
        .WithContainerFiles("/dev-sso", Path.Combine(builder.AppHostDirectory, "DevSso"))
        .WithHttpHealthCheck("/isalive");

    api.WithEnvironment("ScreenHire__Auth__Oidc__dev-sso__Authority", ReferenceExpression.Create($"{devSso.GetEndpoint("http")}/default"))
        .WithEnvironment("ScreenHire__Auth__Oidc__dev-sso__ClientId", "screenhire-dev")
        .WithEnvironment("ScreenHire__Auth__Oidc__dev-sso__ClientSecret", devSsoSecret)
        .WithEnvironment("ScreenHire__Auth__Oidc__dev-sso__DisplayName", "Dev SSO")
        .WaitFor(devSso);
}

// The platform key webhooks are signed with (ScreenHire:Webhooks:SigningKey): CallWebhook automations derive each
// organization's key from it, subscriptions each endpoint's secret. The worker signs; the API derives an endpoint's
// secret to show it once. Generated and kept in the AppHost's user secrets locally; production sets its own secret.
var webhookSigningKey = builder.AddParameter(
    "webhook-signing-key", new GenerateParameterDefault { MinLength = 32, Special = false }, secret: true);
api.WithEnvironment("ScreenHire__Webhooks__SigningKey", webhookSigningKey);

#pragma warning disable CS0618 // AddProject is obsolete in Aspire 17; the legacy model stays (see ScreenHire.AppHost.csproj).
var worker = builder.AddProject<Projects.ScreenHire_Worker>("worker")
#pragma warning restore CS0618
    .WithReference(appDatabase)
    .WithEnvironment("ScreenHire__Webhooks__SigningKey", webhookSigningKey)
    // Automations send transactional email (application received, stage change) from the worker.
    .WithReference(mailpit)
    // Content forensics read candidates' uploads (read only).
    .WithReference(blobs).WaitFor(blobs)
    .WaitFor(api); // the API applies migrations and sets the app role's password in Development

foreach (var (key, value) in settings.GetSection("Distribution").AsEnumerable(makePathsRelative: true))
{
    // The service account key is a secret: it goes through the parameter below, never as plain configuration.
    if (value is not null && !key.Equals("GoogleIndexing:ServiceAccountKeyJson", StringComparison.OrdinalIgnoreCase))
    {
        var name = $"ScreenHire__Distribution__{key.Replace(":", "__", StringComparison.Ordinal)}";
        api.WithEnvironment(name, value);
        worker.WithEnvironment(name, value);
    }
}

foreach (var (key, value) in settings.GetSection("Webhooks").AsEnumerable(makePathsRelative: true))
{
    // The signing key is a secret: it goes through the parameter above, never as plain configuration.
    if (value is not null && !key.Equals("SigningKey", StringComparison.OrdinalIgnoreCase))
    {
        var name = $"ScreenHire__Webhooks__{key.Replace(":", "__", StringComparison.Ordinal)}";
        api.WithEnvironment(name, value);
        worker.WithEnvironment(name, value);
    }
}

// Data requests, record retention, Settings' Tags, the candidate portal, notifications, the sending domain re-check and the AI usage sweeps
// (docs/architecture/data-requests.md, docs/architecture/candidate-portal.md, docs/architecture/notifications.md,
// docs/architecture/ai-usage.md): plain settings, no secrets, read by both hosts.
foreach (var section in new[] { "DataRequests", "Portal", "Retention", "Tags", "Notifications", "SendingDomainRecheck", "AiUsage" })
{
    foreach (var (key, value) in settings.GetSection(section).AsEnumerable(makePathsRelative: true))
    {
        if (value is not null)
        {
            var name = $"ScreenHire__{section}__{key.Replace(":", "__", StringComparison.Ordinal)}";
            api.WithEnvironment(name, value);
            worker.WithEnvironment(name, value);
        }
    }
}

// Candidate email (docs/architecture/email.md): the settings, the key reply addresses are signed with, and, with SendGrid
// on, its API key and the secret its inbound webhook sends. Generated locally like the other keys; production sets its own.
foreach (var (key, value) in settings.GetSection("Email").AsEnumerable(makePathsRelative: true))
{
    // The keys are secrets: they go through the parameters below, never as plain configuration.
    if (value is not null && !key.Equals("SendGrid:ApiKey", StringComparison.OrdinalIgnoreCase)
        && !key.Equals("SendGrid:InboundSecret", StringComparison.OrdinalIgnoreCase)
        && !key.Equals("ReplyKey", StringComparison.OrdinalIgnoreCase))
    {
        var name = $"ScreenHire__Email__{key.Replace(":", "__", StringComparison.Ordinal)}";
        api.WithEnvironment(name, value);
        worker.WithEnvironment(name, value);
    }
}

var emailReplyKey = builder.AddParameter("email-reply-key", new GenerateParameterDefault { MinLength = 32, Special = false }, secret: true);
api.WithEnvironment("ScreenHire__Email__ReplyKey", emailReplyKey);
worker.WithEnvironment("ScreenHire__Email__ReplyKey", emailReplyKey);

// The password of the URL SendGrid posts replies to. Generated locally, so the route exists but nobody can guess its
// credentials; the tests pin it to post a reply the way SendGrid does. Production sets its own and gives SendGrid the URL.
var sendGridInboundSecret = builder.AddParameter(
    "sendgrid-inbound-secret", new GenerateParameterDefault { MinLength = 32, Special = false }, secret: true);
api.WithEnvironment("ScreenHire__Email__SendGrid__InboundSecret", sendGridInboundSecret);

if (string.Equals(settings["Email:SendGrid:Enabled"], "true", StringComparison.OrdinalIgnoreCase))
{
    // Set with `dotnet user-secrets set Parameters:sendgrid-api-key "<key>"` in apps/apphost or by the deployment's secret
    // store. Asked for only in SendGrid mode.
    var sendGridKey = builder.AddParameter("sendgrid-api-key", secret: true);
    api.WithEnvironment("ScreenHire__Email__SendGrid__ApiKey", sendGridKey);
    worker.WithEnvironment("ScreenHire__Email__SendGrid__ApiKey", sendGridKey);
}

// How soon Sign out everywhere reaches the person's other sessions: a plain setting, read by the API.
if (settings["Auth:SecurityStampInterval"] is { } stampInterval)
{
    api.WithEnvironment("ScreenHire__Auth__SecurityStampInterval", stampInterval);
}

// Our own legal documents' addresses: plain settings, read by the API for the sign-in page's agreement line.
foreach (var (key, value) in settings.GetSection("Legal").AsEnumerable(makePathsRelative: true))
{
    if (value is not null)
    {
        api.WithEnvironment($"ScreenHire__Legal__{key.Replace(":", "__", StringComparison.Ordinal)}", value);
    }
}

// The form library: whether equality monitoring forms are offered, read by the API.
foreach (var (key, value) in settings.GetSection("Forms").AsEnumerable(makePathsRelative: true))
{
    if (value is not null)
    {
        api.WithEnvironment($"ScreenHire__Forms__{key.Replace(":", "__", StringComparison.Ordinal)}", value);
    }
}

// Compliance features, each off until turned on: the decision record (the API) and the notice that the checks changed
// (the worker). Both hosts get the section; each reads its own part.
foreach (var (key, value) in settings.GetSection("Compliance").AsEnumerable(makePathsRelative: true))
{
    if (value is not null)
    {
        var name = $"ScreenHire__Compliance__{key.Replace(":", "__", StringComparison.Ordinal)}";
        api.WithEnvironment(name, value);
        worker.WithEnvironment(name, value);
    }
}

// Heading fonts: plain settings, read by the API, which lists, downloads and serves them.
foreach (var (key, value) in settings.GetSection("Fonts").AsEnumerable(makePathsRelative: true))
{
    if (value is not null)
    {
        api.WithEnvironment($"ScreenHire__Fonts__{key.Replace(":", "__", StringComparison.Ordinal)}", value);
    }
}

foreach (var (key, value) in settings.GetSection("CareersEmbedding").AsEnumerable(makePathsRelative: true))
{
    if (value is not null)
    {
        api.WithEnvironment($"ScreenHire__CareersEmbedding__{key.Replace(":", "__", StringComparison.Ordinal)}", value);
    }
}

foreach (var (key, value) in settings.GetSection("Slack").AsEnumerable(makePathsRelative: true))
{
    // The client secret is a secret: it goes through the parameter below, never as plain configuration.
    if (value is not null && !key.Equals("ClientSecret", StringComparison.OrdinalIgnoreCase))
    {
        var name = $"ScreenHire__Slack__{key.Replace(":", "__", StringComparison.Ordinal)}";
        api.WithEnvironment(name, value);
        worker.WithEnvironment(name, value);
    }
}

// The Slack app's client secret (docs/architecture/slack.md), only once a client id is set: a secret parameter, set with
// `dotnet user-secrets set Parameters:slack-client-secret "<secret>"` in apps/apphost or by the deployment's secret store.
// Both hosts get it, so both work out the same mode from the same settings. With no client id nothing asks for it.
if (!string.IsNullOrWhiteSpace(settings["Slack:ClientId"]))
{
    var slackSecret = builder.AddParameter("slack-client-secret", secret: true);
    api.WithEnvironment("ScreenHire__Slack__ClientSecret", slackSecret);
    worker.WithEnvironment("ScreenHire__Slack__ClientSecret", slackSecret);
}

foreach (var (key, value) in settings.GetSection("Billing").AsEnumerable(makePathsRelative: true))
{
    // The keys are secrets: they go through the parameters below, never as plain configuration. Stripe:Enabled only decides
    // whether the parameters are asked for; the rest of Stripe: (Stripe:Tax:*) is plain configuration and goes through.
    if (value is not null && !key.Equals("Stripe:Enabled", StringComparison.OrdinalIgnoreCase)
        && !key.Equals("SecretKey", StringComparison.OrdinalIgnoreCase) && !key.Equals("WebhookSecret", StringComparison.OrdinalIgnoreCase))
    {
        var name = $"ScreenHire__Billing__{key.Replace(":", "__", StringComparison.Ordinal)}";
        api.WithEnvironment(name, value);

        // The worker sends the trial's reminders (the trial's plan and reminder days, and the plans' names) and grants, auto-reloads
        // and expires AI credits (the margin, the credit settings, the sandbox switch, the Stripe settings and address), so it works
        // out the same mode and prices as the API.
        if (key.StartsWith("Trial:", StringComparison.OrdinalIgnoreCase) || key.StartsWith("Plans:", StringComparison.OrdinalIgnoreCase)
            || key.StartsWith("Ai:", StringComparison.OrdinalIgnoreCase) || key.StartsWith("Credits:", StringComparison.OrdinalIgnoreCase)
            || key.StartsWith("Sandbox:", StringComparison.OrdinalIgnoreCase)
            || key.StartsWith("Stripe:", StringComparison.OrdinalIgnoreCase)
            || key.Equals("ApiBaseUrl", StringComparison.OrdinalIgnoreCase) || key.Equals("Timeout", StringComparison.OrdinalIgnoreCase))
        {
            worker.WithEnvironment(name, value);
        }
    }
}

// Stripe's keys (docs/architecture/billing.md), only once the account is enabled: secret parameters, set with
// `dotnet user-secrets set Parameters:stripe-secret-key "<key>"` in apps/apphost or by the deployment's secret store. With
// the setting off nothing asks for them, and billing is hidden or the sandbox.
if (string.Equals(settings["Billing:Stripe:Enabled"], "true", StringComparison.OrdinalIgnoreCase))
{
    // Both hosts get both, so both work out the same mode (BillingOptions.Mode): the worker charges auto-reloads and reads the
    // card a credit purchase saved.
    var stripeSecretKey = builder.AddParameter("stripe-secret-key", secret: true);
    var stripeWebhookSecret = builder.AddParameter("stripe-webhook-secret", secret: true);
    api.WithEnvironment("ScreenHire__Billing__SecretKey", stripeSecretKey);
    api.WithEnvironment("ScreenHire__Billing__WebhookSecret", stripeWebhookSecret);
    worker.WithEnvironment("ScreenHire__Billing__SecretKey", stripeSecretKey);
    worker.WithEnvironment("ScreenHire__Billing__WebhookSecret", stripeWebhookSecret);
}

foreach (var (key, value) in settings.GetSection("Calendar").AsEnumerable(makePathsRelative: true))
{
    // The client secrets are secrets: they go through the parameters below, never as plain configuration.
    if (value is not null && !key.EndsWith("ClientSecret", StringComparison.OrdinalIgnoreCase))
    {
        var name = $"ScreenHire__Calendar__{key.Replace(":", "__", StringComparison.Ordinal)}";
        api.WithEnvironment(name, value);
        worker.WithEnvironment(name, value);
    }
}

// The calendar apps' client secrets (docs/architecture/interview-scheduling.md), each only once its client id is set: a
// secret parameter, set with `dotnet user-secrets set Parameters:google-calendar-client-secret "<secret>"` (or
// microsoft-calendar-client-secret) in apps/apphost or by the deployment's secret store. Both hosts get it, so both work
// out the same providers from the same settings. With no client id nothing asks for a secret.
foreach (var (provider, parameter) in new[] { ("Google", "google-calendar-client-secret"), ("Microsoft", "microsoft-calendar-client-secret") })
{
    if (!string.IsNullOrWhiteSpace(settings[$"Calendar:{provider}:ClientId"]))
    {
        var calendarSecret = builder.AddParameter(parameter, secret: true);
        api.WithEnvironment($"ScreenHire__Calendar__{provider}__ClientSecret", calendarSecret);
        worker.WithEnvironment($"ScreenHire__Calendar__{provider}__ClientSecret", calendarSecret);
    }
}

// The real Indexing API's service account key (job-distribution.md section 5), only in Google mode: a secret parameter,
// set with `dotnet user-secrets set Parameters:google-indexing-service-account-key "<json>"` in apps/apphost or by the
// deployment's secret store. In Off or Local mode there is no parameter, so nothing asks for a key.
if (string.Equals(settings["Distribution:GoogleIndexing:Mode"], "Google", StringComparison.OrdinalIgnoreCase))
{
    var googleKey = builder.AddParameter("google-indexing-service-account-key", secret: true);
    api.WithEnvironment("ScreenHire__Distribution__GoogleIndexing__ServiceAccountKeyJson", googleKey);
    worker.WithEnvironment("ScreenHire__Distribution__GoogleIndexing__ServiceAccountKeyJson", googleKey);
}

foreach (var (key, value) in settings.GetSection("Verification:Llm").AsEnumerable(makePathsRelative: true))
{
    // The API key is a secret: it goes through the parameter below, never as plain configuration.
    if (value is not null && !key.StartsWith("Anthropic", StringComparison.OrdinalIgnoreCase))
    {
        // Both hosts read the prices: the worker prices each call and its credit debit, the API shows AI use in dollars.
        var name = $"ScreenHire__Verification__Llm__{key.Replace(":", "__", StringComparison.Ordinal)}";
        worker.WithEnvironment(name, value);
        api.WithEnvironment(name, value);
    }
}

// Anthropic's API key for the consistency check (verification-engine.md §10.10), only in Anthropic mode: a secret parameter,
// set with `dotnet user-secrets set Parameters:anthropic-api-key "<key>"` in apps/apphost or by the deployment's secret
// store. In the default modes there is no parameter, so nothing asks for a key.
if (string.Equals(settings["Verification:Llm:Provider"], "Anthropic", StringComparison.OrdinalIgnoreCase))
{
    var anthropicKey = builder.AddParameter("anthropic-api-key", secret: true);
    worker.WithEnvironment("ScreenHire__Verification__Llm__Anthropic__ApiKey", anthropicKey);
}

// The local demo's data (the API's DevelopmentDemo, docs/operations/local-demo.md): Brightwater's template, jobs on every
// board, a draft and a closed job, the synthetic applicants and candidates in every stage, once the API starts. Only for
// `pnpm dev` by default: the test stacks make their own data and treat Brightwater as the seeder leaves it, and the
// startup burst of submissions delayed a later live update in the end-to-end tests (verification-engine.md §10.9).
if (demo)
{
    api.WithEnvironment("ScreenHire__Demo__Enabled", "true");
}

if (frontends != FrontendMode.None)
{
    var apiUrl = api.GetEndpoint("http");
    var built = frontends == FrontendMode.Built;

    // Built serves what ships, with no Vite or Astro preview server: their Node processes died mid-run in the end-to-end
    // tests with a native abort (0xC0000409) and no message (docs/process/testing.md, "Flake history"). The static apps
    // go to Caddy, a real static file server, with Caddyfiles in Caddy/; careers runs its own Node server, the one that
    // ships, with no pnpm or Astro CLI around it. Caddy is the official caddy image (Apache-2.0), pinned.
    IResourceBuilder<ContainerResource> StaticSite(string name, string site, int? port) =>
        builder.AddContainer(name, "caddy", "2.10.2-alpine")
            .WithBindMount(Path.Combine(builder.AppHostDirectory, "Caddy", name), "/etc/caddy", isReadOnly: true)
            .WithBindMount(Path.GetFullPath(Path.Combine(builder.AppHostDirectory, "..", site)), "/srv", isReadOnly: true)
            .WithHttpEndpoint(port: port, targetPort: 8080)
            .WithHttpHealthCheck("/");

    // Health checks make WaitFor and the test fixtures wait until each server actually answers, not just until the
    // process starts. Careers' "/" redirects to the demo board, which also proves the API round trip.
    IResourceBuilder<Aspire.Hosting.JavaScript.JavaScriptAppResource> careers = built
        ? builder.AddNodeApp("careers", "../careers", "dist/server/entry.mjs")
        : builder.AddJavaScriptApp("careers", "../careers", "dev");
    careers.WithPnpm(install: false)
        .WithHttpEndpoint(port: PortFor("Careers", 4322), env: "PORT")
        .WithEnvironment("API_URL", apiUrl)
        .WithHttpHealthCheck("/")
        .WaitFor(api);

    // Tenant careers hosts (ADR-0003): {tenant}.{CareersDomain}, the careers endpoint locally, so a board is also at
    // http://brightwater.localhost:<port>/ in the test stacks (Built and None frontends), which exercise tenant-host
    // routing and embedding. The local preview (Dev frontends) keeps the organization in the path instead,
    // http://localhost:<port>/brightwater: a browser on secure DNS, a VPN or a proxy may not resolve *.localhost, and
    // then every careers link the dashboard and the emails gave led nowhere (the owner's walk-through, 2026-11-21). The
    // careers server, the API and the worker read the same ScreenHire:Domains settings, so the canonical, sitemap, feed,
    // job-board API and Google URLs the API builds, and the links the worker emails, follow the pattern.
    var careersDomain = careers.GetEndpoint("http").Property(EndpointProperty.HostAndPort);
    var careersHostPattern = frontends == FrontendMode.Dev ? "{CareersDomain}/{tenant}" : "{tenant}.{CareersDomain}";
    foreach (var resource in new IResourceBuilder<IResourceWithEnvironment>[] { careers, api, worker })
    {
        resource.WithEnvironment("ScreenHire__Domains__CareersDomain", careersDomain)
            .WithEnvironment("ScreenHire__Domains__CareersHostPattern", careersHostPattern);
    }

    if (built)
    {
        StaticSite("marketing", "marketing/dist", PortFor("Marketing", 4321));
    }
    else
    {
        // The developer docs show this stack's API address (PUBLIC_API_URL); a built site has it baked in at build time.
        builder.AddJavaScriptApp("marketing", "../marketing", "dev")
            .WithPnpm(install: false)
            .WithHttpEndpoint(port: PortFor("Marketing", 4321), env: "PORT")
            .WithEnvironment("PUBLIC_API_URL", apiUrl)
            .WithHttpHealthCheck("/");
    }

    // The dashboard reaches the API through its own /v1 path (cookies stay same-origin): the Vite dev server's proxy, or
    // in Built mode the Caddyfile's, which also carries the real-time hub's WebSocket.
    IResourceBuilder<IResourceWithEndpoints> dashboard = built
        ? StaticSite("dashboard", "dashboard/build", PortFor("Dashboard", 4323)).WithEnvironment("API_URL", apiUrl).WaitFor(api)
        : builder.AddViteApp("dashboard", "../dashboard", "dev")
            .WithPnpm(install: false)
            .WithEndpoint("http", endpoint => endpoint.Port = PortFor("Dashboard", 4323))
            .WithEnvironment("API_URL", apiUrl)
            .WithHttpHealthCheck("/")
            .WaitFor(api);

    // Sign-in cookies, OIDC redirect URIs and emailed links point at the dashboard, which reaches the API through its
    // /v1 proxy. Its real endpoint, because ports are random in tests. The worker links to it from mention emails.
    var appHost = dashboard.GetEndpoint("http").Property(EndpointProperty.HostAndPort);
    api.WithEnvironment("ScreenHire__Domains__AppHost", appHost);
    worker.WithEnvironment("ScreenHire__Domains__AppHost", appHost);
}
else
{
    // No dashboard: the API serves its own sign-in redirects, and mention emails link to the same host.
    var appHost = api.GetEndpoint("http").Property(EndpointProperty.HostAndPort);
    api.WithEnvironment("ScreenHire__Domains__AppHost", appHost);
    worker.WithEnvironment("ScreenHire__Domains__AppHost", appHost);
}

api.WithEnvironment("ScreenHire__Domains__ApiHost", api.GetEndpoint("http").Property(EndpointProperty.HostAndPort));

builder.Build().Run();

internal enum FrontendMode
{
    Dev,
    Built,
    None,
}
