
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || "/api"
).replace(/\/+$/, "");

export interface ApiUser {
  id: number;
  uid: string;
  email: string | null;
  login_slug: string | null;
  loginSlug: string | null;
  display_name: string;
  displayName: string;
  is_active: boolean;
  must_change_password: boolean;
  mustChangePassword: boolean;
  role_preset: string | null;
  rolePreset: string | null;
  roles: string[];
  viewOnlyRoles: string[];
  date_joined: string;
  last_login: string | null;
}

interface LoginResponse {
  access: string;
  user: ApiUser;
}

let accessToken: string | null = null;
let csrfPromise: Promise<void> | null = null;
let refreshPromise: Promise<boolean> | null = null;

function getCookie(name: string): string | null {
  const prefix = `${name}=`;

  const item = document.cookie
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(prefix));

  return item
    ? decodeURIComponent(item.substring(prefix.length))
    : null;
}

async function ensureCsrfCookie(): Promise<void> {
  if (getCookie("csrftoken")) return;

  if (!csrfPromise) {
    csrfPromise = (async () => {
      const response = await fetch(
        `${API_BASE_URL}/accounts/csrf/`,
        {
          method: "GET",
          credentials: "include",
        }
      );

      if (!response.ok) {
        throw new Error("Unable to initialize CSRF protection.");
      }

      if (!getCookie("csrftoken")) {
        throw new Error("CSRF cookie was not received.");
      }
    })().finally(() => {
      csrfPromise = null;
    });
  }

  await csrfPromise;
}

function getCsrfHeaders(): Record<string, string> {
  const token = getCookie("csrftoken");

  if (!token) {
    throw new Error("CSRF token is missing.");
  }

  return {
    "X-CSRFToken": token,
  };
}

function getAuthHeaders(): Record<string, string> {
  return accessToken
    ? { Authorization: `Bearer ${accessToken}` }
    : {};
}

// Extract readable error messages from Django REST Framework responses.
function extractApiError(data: unknown): string | null {
  if (typeof data === "string" && data.trim()) {
    return data;
  }

  if (!data || typeof data !== "object") {
    return null;
  }

  const errors = data as Record<string, unknown>;

  // General API errors
  for (const key of [
    "detail",
    "message",
    "non_field_errors",
  ]) {
    const value = errors[key];

    if (typeof value === "string" && value.trim()) {
      return value;
    }

    if (Array.isArray(value)) {
      const messages = value.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0
      );

      if (messages.length > 0) {
        return messages.join(" ");
      }
    }
  }

  // Field-specific validation errors
  for (const [field, value] of Object.entries(errors)) {
    if (Array.isArray(value)) {
      const messages = value.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0
      );

      if (messages.length > 0) {
        return messages.join(" ");
      }
    }

    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }

  return null;
}

async function parseResponse<T>(
  response: Response
): Promise<T> {
  const data: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      extractApiError(data) ||
      `Request failed (${response.status})`;

    throw new Error(message);
  }

  return data as T;
}

export async function apiLogin(
  identifier: string,
  password: string
): Promise<ApiUser> {
  await ensureCsrfCookie();

  const response = await fetch(
    `${API_BASE_URL}/accounts/login/`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...getCsrfHeaders(),
      },
      body: JSON.stringify({
        identifier,
        password,
      }),
    }
  );

  const data = await parseResponse<LoginResponse>(response);

  accessToken = data.access;

  return data.user;
}

export async function apiRefresh(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      await ensureCsrfCookie();

      const response = await fetch(
        `${API_BASE_URL}/accounts/refresh/`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            ...getCsrfHeaders(),
          },
          body: JSON.stringify({}),
        }
      );

      if (!response.ok) {
        accessToken = null;
        return false;
      }

      const data = await response.json();

      accessToken = data.access;

      return Boolean(accessToken);
    } catch {
      accessToken = null;
      return false;
    }
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

export async function apiGetCurrentUser(): Promise<ApiUser> {
  const response = await apiRequest<ApiUser>(
    "/accounts/me/"
  );

  return response;
}

export async function apiLogout(): Promise<void> {
  try {
    await ensureCsrfCookie();

    await fetch(`${API_BASE_URL}/accounts/logout/`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...getCsrfHeaders(),
        ...getAuthHeaders(),
      },
      body: JSON.stringify({}),
    });
  } finally {
    accessToken = null;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retry = true
): Promise<T> {
  const headers = new Headers(options.headers);

  headers.set("Accept", "application/json");

  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  const response = await fetch(
    `${API_BASE_URL}${path}`,
    {
      ...options,
      headers,
      credentials: "include",
    }
  );

  if (
    response.status === 401 &&
    retry &&
    !path.includes("/login/") &&
    !path.includes("/refresh/") &&
    !path.includes("/logout/")
  ) {
    const refreshed = await apiRefresh();

    if (refreshed) {
      return apiRequest<T>(path, options, false);
    }

    accessToken = null;
  }

  return parseResponse<T>(response);
}

export async function apiRestoreSession(): Promise<ApiUser | null> {
  const refreshed = await apiRefresh();

  if (!refreshed) return null;

  try {
    return await apiGetCurrentUser();
  } catch {
    accessToken = null;
    return null;
  }
}

export function apiClearAccessToken(): void {
  accessToken = null;
}
