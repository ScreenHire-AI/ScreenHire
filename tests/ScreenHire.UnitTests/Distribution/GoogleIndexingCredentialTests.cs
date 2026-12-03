using System.Security.Cryptography;
using System.Text.Json;
using Google.Apis.Auth.OAuth2;
using ScreenHire.Application.Distribution.GoogleIndexing;

namespace ScreenHire.UnitTests.Distribution;

/// <summary>
/// The Indexing API's key is loaded as a service account key and nothing else, so a key of another credential type in
/// configuration cannot make the API call out as some other identity. The key is made at run time: no key is committed.
/// </summary>
public sealed class GoogleIndexingCredentialTests
{
    [Fact]
    public void A_service_account_key_loads_scoped_to_the_indexing_api()
    {
        var credential = GoogleIndexingClient.LoadCredential(ServiceAccountKey());

        var serviceAccount = credential.UnderlyingCredential.Should().BeOfType<ServiceAccountCredential>().Subject;
        serviceAccount.Id.Should().Be("indexing@project.example.com");
        serviceAccount.Scopes.Should().Equal(GoogleIndexingClient.Scope);
    }

    [Theory]
    [InlineData("""{ "type": "authorized_user", "client_id": "id", "client_secret": "fictional", "refresh_token": "fictional" }""")]
    [InlineData("""{ "type": "external_account", "audience": "//iam.example.com/pool", "subject_token_type": "urn:ietf:params:oauth:token-type:jwt", "token_url": "https://sts.example.com/v1/token", "credential_source": { "file": "token.txt" } }""")]
    public void A_key_of_another_credential_type_is_refused(string json)
    {
        var load = () => GoogleIndexingClient.LoadCredential(json);

        load.Should().Throw<Exception>();
    }

    private static string ServiceAccountKey()
    {
        using var rsa = RSA.Create(2048);
        return JsonSerializer.Serialize(new Dictionary<string, string>
        {
            ["type"] = "service_account",
            ["project_id"] = "project",
            ["private_key_id"] = "key-1",
            ["private_key"] = rsa.ExportPkcs8PrivateKeyPem(),
            ["client_email"] = "indexing@project.example.com",
            ["client_id"] = "1",
            ["token_uri"] = "https://oauth2.example.com/token",
        });
    }
}
