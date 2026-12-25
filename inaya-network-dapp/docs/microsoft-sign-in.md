# Sign in with Microsoft

A "Continue with Microsoft" button beside Google on the Business OS sign-in page. It is off, and hidden, until these two settings exist in Vercel (Production):

| Setting | Value |
|---|---|
| `NEXT_PUBLIC_MICROSOFT_CLIENT_ID` | Application (client) ID |
| `MICROSOFT_SIGNIN_CLIENT_SECRET` | The secret's value (sensitive) |

`MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` are something else: the Outlook and Office connection has its own app. Never replace those.

## Getting them (free)

1. Open entra.microsoft.com and sign in with a Microsoft account that has a directory.
2. Entra ID, App registrations, New registration. Name: Inaya Network.
3. Supported account types: Any Entra ID Tenant + Personal Microsoft accounts.
4. Redirect URI: Web, `https://www.inayanetwork.com/api/orgs/login/microsoft/callback`. Register. Then add `https://inayanetwork.com/api/orgs/login/microsoft/callback` too (Authentication, Add URI): the site sends the address in `NEXT_PUBLIC_APP_URL`, which has no www.
5. Copy the Application (client) ID.
6. App registrations, Inaya Network, Certificates & secrets (not under Enterprise applications), New client secret, 24 months. Copy the value at once. Note the end date: sign-in with Microsoft stops when it ends.
7. Put both in Vercel and release.

## How it works

- The address in a Microsoft token can be written by any company's administrator, so it is not believed. The first time, a 6-digit code goes to that address and is typed into the same browser. After that the Microsoft account itself is tied to the person.
- Two-step verification and a company's own single sign-on rule apply as with Google.
- Other companies' administrators may have to allow the app once. It asks only for the name and email address.
