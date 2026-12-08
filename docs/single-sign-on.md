---
title: Single sign-on (Tinyauth)
nav_order: 6.5
---

# Single sign-on (Tinyauth and friends)

There are two ways to use Tinyauth (or Authelia, Authentik, Pocket ID...) with Nighttime Ninja:

- **A sign-in button (OpenID Connect).** People choose **Sign in with Tinyauth** on the sign-in page. Set up in the app, no restart, works in the phone and desktop apps, and people can still use passwords and passkeys. Recommended.
- **The whole site behind the proxy (forward-auth).** The proxy signs everyone in before they reach the app. See [further down](#single-sign-on-with-a-reverse-proxy).

## Tinyauth sign-in button (OpenID Connect)

Needs Tinyauth v4 or newer, and `PUBLIC_URL` set to the address people really use (the redirect address is built from it).

1. In Nighttime Ninja, open **Settings → Sign-in** as an admin. The **Tinyauth** card shows the redirect address to register, for example `https://kitchen.example.com/api/auth/sso/tinyauth/callback`.
2. In Tinyauth, create an OIDC client (for example named `nighttime-ninja`) and add that redirect address to it, then restart Tinyauth. With environment variables:

   ```
   TINYAUTH_OIDC_CLIENTS_NIGHTTIME-NINJA_CLIENTID=<the client id>
   TINYAUTH_OIDC_CLIENTS_NIGHTTIME-NINJA_CLIENTSECRET=<the client secret>
   TINYAUTH_OIDC_CLIENTS_NIGHTTIME-NINJA_TRUSTEDREDIRECTURIS=https://kitchen.example.com/api/auth/sso/tinyauth/callback
   ```

3. Back in **Settings → Sign-in**, paste Tinyauth's address (its `APP_URL`, e.g. `https://auth.example.com`), the client ID and the client secret, and choose **Turn on Tinyauth sign-in**. **Test connection** checks Nighttime Ninja can reach it.

Keep the client secret out of git, screenshots and chat: it lives only in Tinyauth's config and in Nighttime Ninja's database, where it's stored encrypted with the session secret and never sent back to the browser.

### Linking accounts

Someone signing in with Tinyauth lands in the account linked to their Tinyauth account:

- **People link their own account:** sign in the usual way, open **Settings → Sign-in and security**, and choose **Link Tinyauth**. After a trip to Tinyauth and back it says *linked as …*. **Unlink** is there too, as long as you still have a password or passkey.
- **Admins link anyone:** **Settings → Users → Linked sign-in**, type the person's Tinyauth username and choose **Link**. The next time that Tinyauth user signs in they land in that account (and the link is confirmed). Tinyauth links always match by username, because Tinyauth's subject changes if the client ID does.
- **Nobody linked yet:** with *Make an account for anyone who signs in with it* turned on, a new Tinyauth user gets an account (or is linked to an account with the same verified email). Left off (the default), unlinked people are turned away on invite-only servers unless they typed a home's join code first, and on closed servers.

A Tinyauth-linked account can't be used through name-only quick sign-in. If the account has two-factor turned on, Nighttime Ninja still asks for the code. Removing the Tinyauth setup warns you first if someone could only sign in with it.

### Other OpenID Connect providers

**Settings → Sign-in → Other single sign-on → Add a provider** works the same way for Authelia, Authentik, Pocket ID, Keycloak or Zitadel. The redirect address is `PUBLIC_URL/api/auth/sso/<name>/callback`, shown before you save. For these, admin links by username only match until the person first signs in; after that the provider's subject is used.

## Single sign-on with a reverse proxy

Besides passwords, passkeys and Google, Nighttime Ninja can let your **reverse proxy** sign people in: Tinyauth, Authelia, Authentik's proxy outpost, oauth2-proxy and so on. The proxy checks who someone is and passes their username in a header. Nighttime Ninja trusts that header **only on requests that come straight from your proxy's address**.

| Variable | Default | Notes |
| --- | --- | --- |
| `FORWARD_AUTH_HEADER` | (off) | The username header. Tinyauth and Authelia use `Remote-User`. Setting this turns forward-auth on. |
| `FORWARD_AUTH_EMAIL_HEADER` | `Remote-Email` | Optional. Used to link an existing account with the same email. |
| `FORWARD_AUTH_NAME_HEADER` | `Remote-Name` | Optional. The display name for new accounts. |
| `FORWARD_AUTH_TRUSTED` | `loopback` | Addresses allowed to send the header: your proxy's IP, or its Docker network as an IPv4 CIDR, comma-separated, e.g. `172.18.0.0/16`. `loopback` means this machine only. `private` (any LAN or Docker address) still works but lets any device on your network sign in as anyone, so the server warns about it at start. |

How it behaves:

- The header username is linked to an account the first time, or to an existing account with the same email (unless that account is already linked to a different proxy username). The very first account on a server is still the admin.
- New people get an account straight away, because the proxy already decided they may come in. They still create a home or join one with its code. Only `closed` sign-up stops new accounts.
- The address checked is the one the request really came from, not `X-Forwarded-For`, so nobody can pretend to be the proxy.
- The person is signed in on every request the proxy forwards, so **Sign out** in the app has no effect; sign out at your proxy.
- Nighttime Ninja's own two-factor isn't asked for; your proxy's login is the gate.
- Name-only quick sign-in can't be used to get into an account the proxy signs in.
- Tablets and apps that signed in with a session (pairing code, password) keep working, and so do home API tokens (Home Assistant, Den Duty, BookBandit). A request with a session or token never looks at the header.
- **Keep the container off the internet except through the proxy,** and set `FORWARD_AUTH_TRUSTED` to your proxy's exact address or network. Since 0.26.0 the default trusts only the same machine; before that it trusted every private address.

## One Tinyauth for Nighttime Ninja, Den Duty and BookBandit

If you run the family's apps together, one Tinyauth login can cover all three. Each app trusts Tinyauth's headers only from the Docker network Traefik is on.

```yaml
services:
  traefik:
    image: traefik:v3
    command:
      - --providers.docker=true
      - --entrypoints.websecure.address=:443
    ports: ["443:443"]
    volumes: ["/var/run/docker.sock:/var/run/docker.sock:ro"]
    networks: [proxy]

  tinyauth:
    image: ghcr.io/steveiliop56/tinyauth:v3
    environment:
      APP_URL: https://auth.example.com
      SECRET_FILE: /run/secrets/tinyauth   # 32 random characters
      USERS: mom:$$2a$$10$$…,dad:$$2a$$10$$…  # tinyauth user create --interactive
    labels:
      traefik.http.routers.tinyauth.rule: Host(`auth.example.com`)
      traefik.http.middlewares.tinyauth.forwardauth.address: http://tinyauth:3000/api/auth/traefik
      traefik.http.middlewares.tinyauth.forwardauth.authResponseHeaders: Remote-User,Remote-Email,Remote-Name
    networks: [proxy]

  nighttime-ninja:
    image: ghcr.io/spacegoose02/nighttime-ninja:latest
    environment:
      PUBLIC_URL: https://kitchen.example.com
      FORWARD_AUTH_HEADER: Remote-User
      FORWARD_AUTH_TRUSTED: 172.18.0.0/16      # the proxy network below
    labels:
      traefik.http.routers.kitchen.rule: Host(`kitchen.example.com`)
      traefik.http.routers.kitchen.middlewares: tinyauth
    networks: [proxy]

  den-duty:
    image: ghcr.io/spacegoose02/den-duty:latest
    environment:
      PUBLIC_URL: https://chores.example.com
      FORWARD_AUTH_HEADER: Remote-User
      FORWARD_AUTH_TRUSTED: 172.18.0.0/16
    labels:
      traefik.http.routers.chores.rule: Host(`chores.example.com`)
      traefik.http.routers.chores.middlewares: tinyauth
    networks: [proxy]

  bookbandit:
    image: ghcr.io/spacegoose02/bookbandit:latest
    environment:
      TRUSTED_PROXIES: 172.18.0.0/16           # BookBandit signs people in by email
      AUTH_HEADER_EMAIL: remote-email
    labels:
      traefik.http.routers.books.rule: Host(`books.example.com`)
      traefik.http.routers.books.middlewares: tinyauth
    networks: [proxy]

networks:
  proxy:
    ipam:
      config: [{ subnet: 172.18.0.0/16 }]
```

Things to know:

- **Give every Tinyauth user an email.** Nighttime Ninja and Den Duty go by the username (and use the email to find an account you already had); BookBandit goes by the email alone. With OAuth logins (Google, GitHub) in Tinyauth the email comes from the provider.
- **Set the same subnet in all three apps,** and pin it on the network as above so it doesn't change when Docker recreates it.
- **The apps talk to each other without the proxy.** Den Duty, Nighttime Ninja and BookBandit link with API tokens. Point each link at the other app's address on the Docker network (for example `http://nighttime-ninja:8080`), or make sure your proxy lets requests with an `Authorization: Bearer` header through to `/api/` without a Tinyauth login.
- **Phone and desktop apps** that can't do a browser login can still sign in with a pairing code; add a Traefik rule without the Tinyauth middleware for `/api/` if your apps can't get past it.
