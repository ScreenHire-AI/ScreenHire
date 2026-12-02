using System.Net;
using Microsoft.Extensions.Options;
using ScreenHire.Api.Applications;
using ScreenHire.Api.Contracts;
using ScreenHire.Api.Demo;
using ScreenHire.Application.Verification;
using ScreenHire.Domain.Applications;
using ScreenHire.Domain.Automations;
using ScreenHire.Domain.Candidates;
using ScreenHire.Domain.Hiring;
using ScreenHire.Domain.Verification;
using ScreenHire.Domain.Jobs;
using ScreenHire.Infrastructure.Verification;

namespace ScreenHire.UnitTests.Verification;

/// <summary>
/// The local adapters and helpers behind the analyzers (IP intelligence, disposable domains, MX, phone numbers, keyed
/// hashing), the Signal Network's off switch, the submission's raw data, and verification levels as automation facts.
/// </summary>
public sealed class VerificationAdapterTests
{
    private static readonly DateTimeOffset Now = new(2026, 10, 20, 9, 0, 0, TimeSpan.Zero);

    private static readonly byte[] Key = "unit-test-key-unit-test-key-0123456789"u8.ToArray();

    [Theory]
    [InlineData("127.0.0.1")]
    [InlineData("10.1.2.3")]
    [InlineData("172.20.0.5")]
    [InlineData("192.168.1.1")]
    [InlineData("169.254.10.10")]
    [InlineData("100.64.0.1")]
    [InlineData("::1")]
    [InlineData("fe80::1")]
    public void Private_addresses_say_nothing(string address) =>
        new IpIntelligence(Options.Create(VerificationHarness.DevelopmentOptions())).Lookup(IPAddress.Parse(address)).Should().BeNull();

    [Fact]
    public void Configured_ranges_and_hosting_asns_describe_an_address()
    {
        var intelligence = new IpIntelligence(Options.Create(VerificationHarness.DevelopmentOptions()));

        var hosting = intelligence.Lookup(IPAddress.Parse("198.51.100.9"))!;
        var home = intelligence.Lookup(IPAddress.Parse("::ffff:192.0.2.10"))!;
        var tor = intelligence.Lookup(IPAddress.Parse("203.0.113.200"))!;

        hosting.Should().BeEquivalentTo(new IpLookup(64497, "Example Cloud Hosting", "US", true, null, ["configured ranges"]));
        home.Hosting.Should().BeFalse();
        home.Country.Should().Be("GB");
        tor.Anonymizer.Should().Be(AnonymizerKind.Tor);
        intelligence.Lookup(IPAddress.Parse("8.8.8.8")).Should().BeNull("no source knows it");
    }

    [Fact]
    public void An_iptoasn_table_finds_the_range_and_marks_known_cloud_asns_as_hosting()
    {
        var table = IpIntelligence.Ip2AsnTable.Parse(
        [
            "1.0.0.0\t1.0.0.255\t13335\tUS\tCLOUDFLARENET",
            "2.0.0.0\t2.0.0.255\t0\tNone\tNot routed",
            "5.0.0.0\t5.0.0.255\t64496\tGB\tEXAMPLE-ISP",
        ]);

        table.Find(IPAddress.Parse("1.0.0.7")).Should().Be((13335, "US", "CLOUDFLARENET"));
        table.Find(IPAddress.Parse("2.0.0.7")).Should().BeNull("unrouted rows are skipped");
        table.Find(IPAddress.Parse("5.0.0.255")).Should().Be((64496, "GB", "EXAMPLE-ISP"));
        table.Find(IPAddress.Parse("6.0.0.1")).Should().BeNull();
    }

    [Fact]
    public void Disposable_domains_come_from_the_embedded_list_and_configuration_and_match_subdomains()
    {
        var domains = new DisposableEmailDomains(Options.Create(VerificationHarness.DevelopmentOptions()));

        domains.Match("mailinator.com").Should().Be("mailinator.com");
        domains.Match("inbox.mailinator.com").Should().Be("mailinator.com");
        domains.Match("TempInbox.Example.Net").Should().Be("tempinbox.example.net");
        domains.Match("example.com").Should().BeNull();
    }

    [Theory]
    [InlineData("example.com", true)]
    [InlineData("mail.example.org", true)]
    [InlineData("tempinbox.example.net", true)]
    [InlineData("anything.test", true)]
    [InlineData("site.invalid", true)]
    [InlineData("brightwater.studio", false)]
    [InlineData("examples.com", false)]
    public void Reserved_test_domains_are_never_looked_up(string domain, bool reserved) =>
        DnsMailDomainChecker.IsReserved(domain).Should().Be(reserved);

    [Fact]
    public async Task Mx_lookups_can_be_switched_off()
    {
        var options = Options.Create(new VerificationOptions { Identity = new IdentityCheckOptions { MxLookup = false } });
        var checker = new DnsMailDomainChecker(options, Microsoft.Extensions.Logging.Abstractions.NullLogger<DnsMailDomainChecker>.Instance);

        (await checker.CheckAsync("brightwater.studio", TestContext.Current.CancellationToken)).Should().Be(MailDomainStatus.Unknown);
    }

    [Fact]
    public void Phone_numbers_are_read_with_their_country_and_line_type()
    {
        PhoneNumbersCheck.Inspect("+44 20 7946 0123", null).Should().BeEquivalentTo(
            new PhoneInspection(true, true, "GB", PhoneLineType.FixedLine, "+442079460123"));
        PhoneNumbersCheck.Inspect("+44 56 0123 4567", null).LineType.Should().Be(PhoneLineType.Voip);
        PhoneNumbersCheck.Inspect("020 7946 0123", "GB").E164.Should().Be("+442079460123");
        PhoneNumbersCheck.Inspect("020 7946 0123", null).Parsed.Should().BeFalse();
        // Ofcom's drama mobile range is not a valid number; its country code still says where it claims to be.
        PhoneNumbersCheck.Inspect("+44 7700 900123", null).Should().BeEquivalentTo(
            new PhoneInspection(true, false, "GB", PhoneLineType.Unknown, null));
        PhoneNumbersCheck.Inspect("not a number", "GB").Parsed.Should().BeFalse();
    }

    // Odd ways of typing a phone (libphonenumber-csharp 9.0.42 to 9.0.44): each is read, never thrown on, and an extension
    // leaves the number itself valid.
    [Fact]
    public void Unusual_phone_input_is_read_without_throwing()
    {
        PhoneNumbersCheck.Inspect("++0044 20 7946 0123", "GB").Should().BeEquivalentTo(
            new PhoneInspection(true, true, "GB", PhoneLineType.FixedLine, "+442079460123"));
        PhoneNumbersCheck.Inspect("tel:020-7946-0123;phone-context=foo-bar.com", "GB").Parsed.Should().BeTrue();
        PhoneNumbersCheck.Inspect("+44 20 7946 0123 ext. 5", null).Should().BeEquivalentTo(
            new PhoneInspection(true, true, "GB", PhoneLineType.FixedLine, "+442079460123"));

        var superscript = () => PhoneNumbersCheck.Inspect("+44 20 7946 012³", null);
        superscript.Should().NotThrow();
        var tamilHundred = () => PhoneNumbersCheck.Inspect("+44 20 7946 0௱", null);
        tamilHundred.Should().NotThrow();
    }

    [Fact]
    public void Emails_normalise_without_their_plus_tag()
    {
        Identifiers.NormalizeEmail(" Sam+Jobs@Example.COM ").Should().Be("sam@example.com");
        Identifiers.NormalizeEmail("talentdesk+reed@example.net").Should().Be(Identifiers.NormalizeEmail("talentdesk+hale@example.net"));
        Identifiers.NormalizeEmail("not-an-email").Should().BeNull();
        Identifiers.EmailDomain("sam@Example.org").Should().Be("example.org");
    }

    [Fact]
    public void Device_hashes_match_within_an_organization_and_never_across()
    {
        var first = Guid.CreateVersion7();
        var second = Guid.CreateVersion7();

        var hash = KeyedHashing.DeviceHash(Key, first, "device-1");

        KeyedHashing.DeviceHash(Key, first, "device-1").Should().Be(hash).And.HaveLength(64).And.NotContain("device");
        KeyedHashing.DeviceHash(Key, second, "device-1").Should().NotBe(hash);
        KeyedHashing.DeviceHash(Key, first, " ").Should().BeNull();
    }

    [Fact]
    public void Network_hashes_normalise_identifiers_and_need_a_long_key()
    {
        KeyedHashing.NetworkHash(Key, SignalNetworkIdentifierKind.Email, "Sam+x@Example.com")
            .Should().Be(KeyedHashing.NetworkHash(Key, SignalNetworkIdentifierKind.Email, "sam@example.com"));
        KeyedHashing.NetworkHash(Key, SignalNetworkIdentifierKind.Phone, "+44 20 7946 0123")
            .Should().Be(KeyedHashing.NetworkHash(Key, SignalNetworkIdentifierKind.Phone, "+442079460123"));
        KeyedHashing.NetworkHash(Key, SignalNetworkIdentifierKind.Email, "sam@example.com")
            .Should().NotBe(KeyedHashing.NetworkHash(Key, SignalNetworkIdentifierKind.Device, "sam@example.com"));
        KeyedHashing.ParseKey("too short").Should().BeNull();
        KeyedHashing.ParseKey(new string('k', 32)).Should().HaveCount(32);
    }

    [Fact]
    public void The_signal_network_is_off_by_default_and_a_host_refuses_to_start_with_it_on()
    {
        new VerificationOptions().SignalNetwork.Enabled.Should().BeFalse();

        var gate = new SignalNetworkGate();

        gate.Validate(null, new VerificationOptions()).Succeeded.Should().BeTrue();
        gate.Validate(null, new VerificationOptions { SignalNetwork = new SignalNetworkOptions { Enabled = true } })
            .Failed.Should().BeTrue();
    }

    [Fact]
    public void A_host_refuses_to_keep_raw_network_data_longer_than_the_privacy_notice_promises()
    {
        var limit = new RetentionLimit();

        limit.Validate(null, new VerificationOptions()).Succeeded.Should().BeTrue();
        limit.Validate(null, Keeping(1)).Succeeded.Should().BeTrue();
        limit.Validate(null, Keeping(30)).Succeeded.Should().BeTrue();
        limit.Validate(null, Keeping(31)).Failed.Should().BeTrue("the careers notice says within 30 days");
        limit.Validate(null, Keeping(0)).Failed.Should().BeTrue();

        static VerificationOptions Keeping(int days) => new() { Retention = new RetentionOptions { RawNetworkDays = days } };
    }

    [Fact]
    public void The_worker_refuses_to_start_with_an_ip_data_file_that_does_not_exist()
    {
        var files = new NetworkSourceFiles();
        var existing = Path.GetTempFileName();
        var missing = Path.Combine(Path.GetTempPath(), $"{Guid.NewGuid():N}.tsv");
        try
        {
            files.Validate(null, new VerificationOptions()).Succeeded.Should().BeTrue("an unset file is a source that is off");
            files.Validate(null, Reading(existing, existing)).Succeeded.Should().BeTrue();

            var result = files.Validate(null, Reading(missing, existing));

            result.Failed.Should().BeTrue();
            result.FailureMessage.Should().Contain("Ip2AsnFile").And.NotContain("TorExitListFile");
        }
        finally
        {
            File.Delete(existing);
        }

        static VerificationOptions Reading(string ip2Asn, string torExits) =>
            new() { Network = new NetworkIntelligenceOptions { Ip2AsnFile = ip2Asn, TorExitListFile = torExits } };
    }

    [Fact]
    public void The_synthetic_applicants_saw_the_notice_version_the_careers_site_shows()
    {
        var apply = File.ReadAllText(RepositoryFiles.PathTo("apps", "careers", "src", "lib", "apply.ts"));
        var careers = System.Text.RegularExpressions.Regex.Match(apply, @"export const NOTICE_VERSION = '([^']+)'");

        careers.Success.Should().BeTrue("apps/careers/src/lib/apply.ts exports NOTICE_VERSION");
        DevelopmentDemo.PrivacyNoticeVersion.Should().Be(careers.Groups[1].Value);

        // The test helpers' copy, read as text: this project does not reference ScreenHire.Testing.
        var helpers = File.ReadAllText(RepositoryFiles.PathTo("tests", "ScreenHire.Testing", "SyntheticApplications.cs"));
        var tests = System.Text.RegularExpressions.Regex.Match(helpers, @"PrivacyNoticeVersion = ""([^""]+)""");
        tests.Success.Should().BeTrue("tests/ScreenHire.Testing/SyntheticApplications.cs declares PrivacyNoticeVersion");
        tests.Groups[1].Value.Should().Be(careers.Groups[1].Value);
    }

    [Fact]
    public void A_submission_stores_a_salted_device_hash_clean_markers_and_page_times_in_range_only()
    {
        var application = Application();
        var options = new VerificationOptions { DeviceHashKey = new string('k', 40) };
        IReadOnlyList<PageTimeInput> pages =
        [
            new("details", 30), new("page-1", 95), new("page-1", 5), new("review", 1801), new("page-2", -1), new("<script>", 3),
            new("a-much-too-long-page-name", 3),
        ];

        var observation = new SubmissionSession("192.0.2.10", "Mozilla/5.0", "device-1", pages, ["WebDriver", "webdriver", "bad marker!", ""])
            .ToObservation(application, options, Now);
        var keyless = new SubmissionSession(null, null, "device-1", null, null).ToObservation(application, new VerificationOptions(), Now);
        var tooMany = new SubmissionSession(null, null, null, [.. Enumerable.Range(1, 61).Select(i => new PageTimeInput($"page-{i}", 1))], null)
            .ToObservation(application, new VerificationOptions(), Now);

        observation.DeviceHash.Should().Be(KeyedHashing.DeviceHash(KeyedHashing.ParseKey(options.DeviceHashKey)!, application.OrganizationId, "device-1"));
        observation.AutomationMarkers.Should().Equal("webdriver");
        observation.PageTimes.Should().Equal(new PageTime("details", 30), new PageTime("page-1", 95));
        observation.FormStartedAt.Should().BeNull("submit velocity reads the time on each page, not a start time");
        observation.ResumedFromDraft.Should().BeFalse();
        observation.ExpiresAt.Should().Be(Now.AddDays(30));
        keyless.DeviceHash.Should().BeNull("without a key, no fingerprint is stored");
        keyless.PageTimes.Should().BeEmpty();
        tooMany.PageTimes.Should().BeEmpty("more pages than any form has is not believable, and never refuses the application");
    }

    [Fact]
    public void A_submission_from_a_draft_records_which_answers_it_carried_over()
    {
        var organization = Guid.CreateVersion7();
        var job = new Job { OrganizationId = organization, Title = "Engineer", Slug = "engineer" };
        var candidate = Candidate.Create(organization, "Casey", "Morgan", "casey@example.com", null, Now);
        var intake = new ApplicationIntake(
            ApplicationSource.CareersSite,
            [new ApplicationAnswer("notice", "Two weeks"), new ApplicationAnswer("shifts", Values: ["a", "b"]), new ApplicationAnswer("why", "Changed my mind")],
            "notice-version", false, BotCheckResult.NotChecked);
        var application = JobApplication.Submit(job, candidate, false, AiUseDeclaration.NotProvided, null, Now, null, intake).Application;
        var draft = ApplicationDraft.Create(organization, job.Id, "Casey@Example.com ", new ApplicationDraftContent(
            "Casey", null, null,
            [new ApplicationAnswer("notice", "Two weeks"), new ApplicationAnswer("shifts", Values: ["a", "b"]), new ApplicationAnswer("why", "Because")],
            false, AiUseDeclaration.NotProvided, null), Now.AddDays(-2));

        var observation = new SubmissionSession(null, null, null, [new("page-1", 20)], null)
            .ToObservation(application, new VerificationOptions(), Now, draft);

        draft.Email.Should().Be("casey@example.com");
        observation.ResumedFromDraft.Should().BeTrue();
        observation.CarriedOverQuestionIds.Should().Equal("notice", "shifts");
    }

    [Fact]
    public void A_submission_with_an_accommodation_stores_no_timing()
    {
        var organization = Guid.CreateVersion7();
        var job = new Job { OrganizationId = organization, Title = "Engineer", Slug = "engineer" };
        var candidate = Candidate.Create(organization, "Casey", "Morgan", "casey@example.com", null, Now);
        var application = JobApplication.Submit(job, candidate, true, AiUseDeclaration.NotProvided, null, Now, null).Application;

        var observation = new SubmissionSession("192.0.2.10", "Mozilla/5.0", null, [new("details", 30)], null)
            .ToObservation(application, new VerificationOptions(), Now);

        observation.PageTimes.Should().BeEmpty();
        observation.FormStartedAt.Should().BeNull();
    }

    [Fact]
    public void Automation_facts_read_the_latest_verification_levels_before_the_trigger()
    {
        var application = Application();
        var submitted = Event(application, ApplicationEventType.Submitted, new ApplicationEventData(ToStageId: "applied"), Now);
        var first = Event(application, ApplicationEventType.VerificationAssessed,
            new ApplicationEventData(AuthenticityLevel: "NoConcerns", AiAssistanceLevel: "NotIndicated"), Now.AddMinutes(1));
        var second = Event(application, ApplicationEventType.VerificationAssessed,
            new ApplicationEventData(AuthenticityLevel: "ReviewSuggested", AiAssistanceLevel: "SomeIndicators"), Now.AddMinutes(2));
        ApplicationEvent[] timeline = [submitted, first, second];

        var atFirst = AutomationFacts.FromTimeline(timeline, first.Id, TriggerType.VerificationAssessed, first.OccurredAt);
        var atSecond = AutomationFacts.FromTimeline(timeline, second.Id, TriggerType.VerificationAssessed, second.OccurredAt);
        var beforeAny = AutomationFacts.FromTimeline(timeline, submitted.Id, TriggerType.ApplicationSubmitted, submitted.OccurredAt);

        atFirst.ValuesOf(FactSchema.VerificationAuthenticity).Should().Equal("NoConcerns");
        atSecond.ValuesOf(FactSchema.VerificationAuthenticity).Should().Equal("ReviewSuggested");
        atSecond.ValuesOf(FactSchema.VerificationAiAssistance).Should().Equal("SomeIndicators");
        beforeAny.ValuesOf(FactSchema.VerificationAuthenticity).Should().BeEmpty();
    }

    private static JobApplication Application()
    {
        var organization = Guid.CreateVersion7();
        var job = new Job { OrganizationId = organization, Title = "Engineer", Slug = "engineer" };
        var candidate = Candidate.Create(organization, "Casey", "Morgan", "casey@example.com", null, Now);
        return JobApplication.Submit(job, candidate, false, AiUseDeclaration.NotProvided, null, Now, null).Application;
    }

    private static ApplicationEvent Event(JobApplication application, ApplicationEventType type, ApplicationEventData data, DateTimeOffset at) =>
        new() { OrganizationId = application.OrganizationId, ApplicationId = application.Id, Type = type, Data = data, OccurredAt = at };
}
