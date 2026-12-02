using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.Extensions.Options;
using MimeKit;

namespace ScreenHire.Infrastructure.Email;

/// <summary>Where <see cref="SmtpEmailSender"/> delivers mail and who it is from.</summary>
public sealed class SmtpEmailOptions
{
    /// <summary>The SMTP server as <c>smtp://host:port</c> (Aspire's Mailpit connection string format).</summary>
    public required Uri Server { get; set; }

    /// <summary>The From address, e.g. <c>ScreenHire &lt;no-reply@example.com&gt;</c>.</summary>
    public required string From { get; set; }
}

/// <summary>
/// SMTP through MailKit (MIT). TLS on connect for port 465, otherwise STARTTLS when the relay offers it. That is
/// opportunistic: an on-path attacker can strip the offer, so a production relay should require TLS and add
/// credentials here. Locally it delivers to Mailpit, which offers neither TLS nor authentication.
/// </summary>
public sealed class SmtpEmailSender(IOptions<SmtpEmailOptions> options) : IEmailSender
{
    public async Task SendAsync(EmailMessage message, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(message);
        var settings = options.Value;
        var mime = new MimeMessage();
        mime.From.Add(MailboxAddress.Parse(message.From ?? settings.From));
        mime.To.Add(MailboxAddress.Parse(message.To));
        if (message.ReplyTo is { Length: > 0 } replyTo)
        {
            mime.ReplyTo.Add(MailboxAddress.Parse(replyTo));
        }

        mime.Subject = message.Subject;
        var body = new BodyBuilder { TextBody = message.TextBody, HtmlBody = message.HtmlBody };
        foreach (var attachment in message.Attachments ?? [])
        {
            body.Attachments.Add(attachment.FileName, attachment.Content, ContentType.Parse(attachment.ContentType));
        }

        mime.Body = body.ToMessageBody();

        await using var client = new SmtpClient();
        await client.ConnectAsync(settings.Server.Host, settings.Server.Port, SecureSocketOptions.Auto, cancellationToken);
        await client.SendAsync(mime, cancellationToken);
        await client.DisconnectAsync(quit: true, cancellationToken);
    }
}
