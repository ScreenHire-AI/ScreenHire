using ScreenHire.Domain.Verification;

namespace ScreenHire.Application.Verification;

/// <summary>How the provider speaks.</summary>
public enum ModelProtocol
{
    /// <summary>Anthropic's own API, through its official SDK.</summary>
    Anthropic,

    /// <summary>The OpenAI chat API, which most other providers also offer.</summary>
    OpenAi,
}

/// <summary>
/// What a provider preset fills in for the person: the address. The person enters the key, which every provider here takes
/// as an <c>Authorization: Bearer</c> header (Anthropic's SDK sends it that way from version 13); the model list comes from
/// the provider's own models endpoint at run time, never from code.
/// </summary>
/// <param name="Provider">The preset.</param>
/// <param name="Protocol">How the provider speaks.</param>
/// <param name="BaseUrl">The fixed address, or null when the person enters it.</param>
/// <param name="BaseUrlEditable">Whether the person enters the address (Azure OpenAI's resource, or any other endpoint).</param>
/// <param name="ListsModels">Whether the provider's models endpoint lists what the key can use. Azure lists base models, not the deployments a key calls.</param>
public sealed record ModelPreset(ModelProvider Provider, ModelProtocol Protocol, string? BaseUrl, bool BaseUrlEditable, bool ListsModels);

/// <summary>
/// The provider presets (docs/architecture/ai-usage.md, "Providers"). A fixed address is the provider's public API address,
/// the same for everyone. Model ids are never kept here.
/// </summary>
public static class ModelPresets
{
    /// <summary>The prefix Google puts on the model ids in its models list, which the chat endpoint does not take.</summary>
    private const string GeminiIdPrefix = "models/";

    public static IReadOnlyList<ModelPreset> All { get; } =
    [
        new(ModelProvider.Anthropic, ModelProtocol.Anthropic, null, false, true),
        new(ModelProvider.OpenAi, ModelProtocol.OpenAi, "https://api.openai.com/v1", false, true),
        new(ModelProvider.OpenRouter, ModelProtocol.OpenAi, "https://openrouter.ai/api/v1", false, true),
        new(ModelProvider.AzureOpenAi, ModelProtocol.OpenAi, null, true, false),
        new(ModelProvider.Gemini, ModelProtocol.OpenAi, "https://generativelanguage.googleapis.com/v1beta/openai", false, true),
        new(ModelProvider.OpenAiCompatible, ModelProtocol.OpenAi, null, true, true),
    ];

    public static ModelPreset For(ModelProvider provider) =>
        All.Single(p => p.Provider == provider);

    /// <summary>
    /// The address to call: the preset's own, or the one the person typed. For Azure OpenAI a bare resource address
    /// (<c>https://name.openai.azure.com</c>) gets the v1 path added. Null when there is none to call.
    /// </summary>
    public static string? ResolveBaseUrl(ModelProvider provider, string? typed)
    {
        var preset = For(provider);
        if (preset.Protocol == ModelProtocol.Anthropic)
        {
            return null;
        }

        if (!preset.BaseUrlEditable)
        {
            return preset.BaseUrl;
        }

        if (OrganizationModels.BaseUrlProblem(typed) is not null)
        {
            return null;
        }

        var trimmed = typed!.Trim().TrimEnd('/');
        if (provider == ModelProvider.AzureOpenAi && new Uri(trimmed).AbsolutePath is "" or "/")
        {
            return trimmed + "/openai/v1";
        }

        return trimmed;
    }

    /// <summary>
    /// What is wrong with the address in a request, in words, or null. A preset with a fixed address takes none (the person
    /// is not asked for one); Anthropic takes none; the others need a valid https address.
    /// </summary>
    public static string? BaseUrlProblem(ModelProvider provider, string? typed)
    {
        var preset = For(provider);
        if (preset.BaseUrlEditable)
        {
            return OrganizationModels.BaseUrlProblem(typed);
        }

        return string.IsNullOrWhiteSpace(typed) ? null : $"{provider} has a fixed address. Leave the address empty.";
    }

    /// <summary>A model id as the chat endpoint takes it: Google's list prefixes ids with <c>models/</c>.</summary>
    public static string ModelIdOf(ModelProvider provider, string listed) =>
        provider == ModelProvider.Gemini && listed.StartsWith(GeminiIdPrefix, StringComparison.Ordinal) ? listed[GeminiIdPrefix.Length..] : listed;
}
