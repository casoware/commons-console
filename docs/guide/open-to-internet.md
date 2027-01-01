# Before you open it to the internet

The public pages, the forms and the sign-in page are open to anybody who knows the address. This page lists what the application does about robots and strangers, and what the operator has to do in front of it.

## Checklist

1. Serve it only through a reverse proxy with HTTPS. Keep the application port on `127.0.0.1` or a private network, so that nobody can go around the proxy.
2. Set [`TRUSTED_PROXY_HOPS`](#tell-it-about-your-proxy).
3. Sign in, open **Settings** and look at **Request limits**. It must name your own internet address.
4. Check what each public form asks for and who reviews it.
5. Look at what a visitor sees: open the site in a private window.
6. Take a [backup](../DEPLOYMENT.md#back-up) and test a restore.

## Tell it about your proxy

Limits count per internet address. Behind a proxy, every request comes from the address of the proxy. The proxy writes the visitor's address into the header `X-Forwarded-For`, but a visitor can write that header too. So the application has to know how many proxies are yours:

| Your setup | `TRUSTED_PROXY_HOPS` |
|---|---|
| No proxy in front | `0`, the default. The header is ignored |
| One reverse proxy | `1` |
| A tunnel or content network, then your own reverse proxy | `2` |

Each trusted proxy has to add the address it was called from to the end of `X-Forwarded-For`. It also has to pass `Host` or `X-Forwarded-Host`, and set `X-Forwarded-Proto`. Common reverse proxies do this, some only after you turn it on.

- **Too low:** all visitors count as one. One robot can then use up the limits for everybody.
- **Too high:** a visitor can choose the address that is counted.

After a change, restart the application and check the address under **Request limits** in **Settings**. An IPv6 address counts with its network, the first 64 bits, because one household has that many.

## Request limits

An administrator sees and changes them in [**Settings**](settings.md#request-limits). Over a limit, the answer is always the same: "Too many requests", with the time to wait. It never says whether an account exists.

The counts are in the database, so a restart does not clear them. The first time in a period that somebody reaches a limit is in the audit record with the address. Counts are removed when their period ends.

## What strangers can reach

| What | They can | Bounded by |
|---|---|---|
| Public pages, document search | Read what was released to the public | Searches per network |
| Public documents, meeting files, pictures | Download them | Files per network |
| Public forms | Send answers and files to the reviewer | Forms per network, submissions per form and day, messages per email address |
| Links from a form receipt | See the status of that one submission and answer a question | Searches per network, 24 hours |
| Sign-in, links, codes, password reset | Cause a message to an account that exists | Steps and messages per network, attempts per account, messages per email address |
| Recovery and address confirmation links | Finish what an administrator started | Steps per network |
| Payment provider notices | Nothing without the signature of the provider | Size |
| `/api/health` | Learn whether the application and its database work. Through a trusted proxy it names no versions | |

Everything else needs a session. There is no public sign-up.

Pages themselves are not counted. If you expect floods of requests, limit them at the proxy.

## What the forms do with a suspected robot

Visitors have no puzzle to solve, and nothing is sent to another company. A submission is set aside if:

- a field that people cannot see was filled in,
- it arrived within 3 seconds after the form was opened, or
- the answers hold more than 3 web addresses.

The sender sees the usual confirmation. Nobody is told, no receipt is sent and the submission is not in the list. Reviewers find it in **Forms** under [**Submissions to check**](website-forms.md#submissions-to-check).

A form is also tied to the browser it was opened in, with a cookie that holds a random value and ends with the browser session. It can be sent for 2 hours.

An address that a visitor typed is only ever a recipient, never the sender. Mail to it follows the [mail limits](settings.md#mail-while-you-prepare).

## What browsers are told

Each response tells the browser to run only the application's own scripts, to load nothing from other sites, not to show the pages inside another site and not to tell other sites which page a link was on. Pages and files may not be kept by a shared cache. Only the application's own scripts, styles and fonts may.

Over HTTPS, at an address from `APP_BASE_URL` or `APP_ADDITIONAL_ORIGINS`, the browser also learns to use HTTPS for the next year.

## What is left to the proxy

- The certificate, and a redirect from HTTP to HTTPS.
- Room for uploads: allow request bodies of 17 MiB and a transfer time of 2 minutes.
- Limits on connections and on requests for pages, if you need them.
- Do not add a cache, and do not replace the headers above. A second `Content-Security-Policy` applies together with the first and can break pages.
- Access logs. They hold the addresses of visitors. Decide how long you keep them.
