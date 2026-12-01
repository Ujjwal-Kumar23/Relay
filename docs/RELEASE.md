# First GitHub release

Run these checks from the repository root before the initial commit.

~~~sh
npm ci
npm run lint
npm run build
npm test
npm audit
npm run test:browser
git diff --cached --check
git diff --cached --stat
~~~

See [README](../README.md#verification) for the browser, MongoDB and Mailpit options. GitHub Actions runs install, lint, the Node suite and the build with a MongoDB service. Browser and device checks are run separately.

The committed environment examples contain defaults and placeholders. Local environment files, package credentials, private keys, service data, build output and test reports are excluded with `.gitignore`. Populate provider credentials directly in the hosting environment when deployment is approved.

## Regenerate screenshots

Build the client, then run `node --test server/browser/screenshots.js`. The capture runs in an isolated MongoDB database and uses fictional accounts, randomized temporary passwords, and synthetic conversation data. Set `TEST_MONGODB_URI` or `RELAY_TEST_BROWSER` if needed. The PNG files are saved in `docs/screenshots/`.

## Publish after approval

Create an empty GitHub repository without a README or other starter file. Substitute the actual repository URL before running the last two commands.

~~~sh
git status --short
git diff --cached --check
git commit -m "Initial Relay release"
git remote add origin https://github.com/YOUR-USERNAME/Relay.git
git push -u origin main
~~~

The commands assume the source has already been staged on `main`. See [GitHub’s instructions for adding locally hosted code](https://docs.github.com/en/repositories/creating-and-managing-repositories/adding-locally-hosted-code-to-github).
