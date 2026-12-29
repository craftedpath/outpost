// Stands in for `agy acp --login`: prints Google's link, then reads the pasted code.
import { createInterface } from "node:readline";

const link = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=test&code_challenge=abc&code_challenge_method=S256"
  + "&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&scope=openid&state=test";
process.stdout.write(`Open this link in a browser to log in with Google:\n\n  ${link}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`);
const lines = createInterface({ input: process.stdin });
lines.once("line", (code) => {
  if (code === "good-code") {
    process.stdout.write("Logged in.\n");
    process.exit(0);
  }
  process.stderr.write("couldn't log in: token exchange failed: oauth2: \"invalid_grant\" \"Malformed auth code.\"\n");
  process.exit(1);
});
lines.once("close", () => {
  process.stderr.write("login cancelled: no authorization code was entered\n");
  process.exit(1);
});
