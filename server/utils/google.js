import config from "../config.js";

const GOOGLE_LOGIN_PAGE = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_PROFILE_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export const googleIsSetUp = Boolean(config.google.clientId && config.google.clientSecret);

export function googleLoginUrl(state) {
  const params = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: config.google.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state: state,
    prompt: "select_account",
  });
  return GOOGLE_LOGIN_PAGE + "?" + params.toString();
}

export async function readGoogleProfile(code) {
  const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: code,
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      redirect_uri: config.google.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const tokens = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || typeof tokens.access_token !== "string") {
    console.error(`Google refused the sign-in code (${tokens.error || tokenResponse.status}: ${tokens.error_description || "no details"}).`);
    return null;
  }

  const profileResponse = await fetch(GOOGLE_PROFILE_URL, {
    headers: { Authorization: "Bearer " + tokens.access_token },
  });
  if (!profileResponse.ok) {
    console.error(`Google did not give the profile (status ${profileResponse.status}).`);
    return null;
  }
  return profileResponse.json();
}
