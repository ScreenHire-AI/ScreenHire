using System.Text.Json;
using Aspire.Hosting;
using Aspire.Hosting.ApplicationModel;

namespace ScreenHire.IntegrationTests.Production;

/// <summary>
/// The API reference is public in production at the same path as in development: it documents the public API and holds
/// no data, and the dashboard's API keys and Webhooks pages link to it. It shows the public document, what a key can call,
/// while the full document that feeds the generated client stays served too.
/// </summary>
[Collection<OwnStackRun>]
public sealed class ApiReferenceTests(ProductionApiFixture fixture) : IClassFixture<ProductionApiFixture>
{
    private static readonly TimeSpan StartTimeout = TimeSpan.FromMinutes(3);

    // As long as every other fixture gives an API process to answer (AppHostFixture's 3 minutes): a cold `dotnet run` beside
    // the end-to-end suite on a busy machine printed nothing for over a minute, then served normally.
    private static readonly TimeSpan ListenTimeout = TimeSpan.FromMinutes(3);

    [Fact]
    public async Task The_api_reference_and_its_openapi_file_are_served_with_production_settings()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        using (var starting = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
        {
            starting.CancelAfter(StartTimeout);
            await fixture.App.ResourceNotifications.WaitForResourceAsync(
                "api", [KnownResourceStates.Running, .. KnownResourceStates.TerminalStates], starting.Token);
        }

        using var client = fixture.CreateHttpClient("api");

        using var reference = await GetOnceListeningAsync(client, "/scalar", cancellationToken);
        using var openApi = await client.GetAsync("/openapi/v1.json", cancellationToken);
        using var published = await client.GetAsync("/openapi/public.json", cancellationToken);
        using var meta = await client.GetAsync("/v1/meta", cancellationToken);

        reference.StatusCode.Should().Be(HttpStatusCode.OK);
        reference.Content.Headers.ContentType?.MediaType.Should().Be("text/html");
        var page = await reference.Content.ReadAsStringAsync(cancellationToken);
        page.Should().Contain("\"telemetry\":false", "the public page sends Scalar no telemetry")
            .And.Contain("\"withDefaultFonts\":false", "nor loads fonts from Scalar's CDN")
            .And.Contain("\"agent\":{\"disabled\":true}", "nor offers Scalar's hosted AI chat on our API")
            .And.Contain("\"mcp\":{\"disabled\":true}", "nor Scalar's hosted MCP server");
        // Scalar lists each document as a source, its url relative to the page.
        page.Should().Contain("\"url\":\"openapi/public.json\"", "the reference shows the public document, what a key can call");
        openApi.StatusCode.Should().Be(HttpStatusCode.OK);
        (await openApi.Content.ReadAsStringAsync(cancellationToken)).Should().Contain("\"openapi\"");
        published.StatusCode.Should().Be(HttpStatusCode.OK);
        using var served = JsonDocument.Parse(await published.Content.ReadAsStringAsync(cancellationToken));
        using var committed = JsonDocument.Parse(await File.ReadAllTextAsync(CommittedPublicDocument(), cancellationToken));
        served.RootElement.GetProperty("info").GetProperty("title").GetString().Should().Be("ScreenHire API");
        foreach (var section in new[] { "paths", "webhooks" })
        {
            // The developer docs and the dashboard read the committed file; the running API must serve what it says.
            Keys(served.RootElement, section).Should().Equal(Keys(committed.RootElement, section), section);
        }

        (await meta.Content.ReadAsStringAsync(cancellationToken)).Should().Contain("\"Production\"", "the fixture runs the API in Production");
    }

    private static List<string> Keys(JsonElement document, string section) =>
        [.. document.GetProperty(section).EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal)];

    // packages/api-client/openapi_public.json, under the folder that holds ScreenHire.slnx.
    private static string CommittedPublicDocument()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "ScreenHire.slnx")))
        {
            directory = directory.Parent;
        }

        return directory is null
            ? throw new InvalidOperationException($"No ScreenHire.slnx above {AppContext.BaseDirectory}.")
            : Path.Combine(directory.FullName, "packages", "api-client", "openapi_public.json");
    }

    // The process is running before Kestrel listens, so the first requests may be refused.
    private static Task<HttpResponseMessage> GetOnceListeningAsync(HttpClient client, string path, CancellationToken cancellationToken) =>
        Wait.ForAsync<HttpResponseMessage>(
            async deadline =>
            {
                try
                {
                    return await client.GetAsync(path, deadline);
                }
                catch (HttpRequestException)
                {
                    return null;
                }
            },
            () => $"the Production API to listen and answer {path}",
            cancellationToken,
            ListenTimeout);
}
