/**
 * Fly.io Apps API helpers.
 *
 * Provides reusable CRUD operations for Fly.io apps, enabling the provisioner
 * to create and destroy per-database Fly apps. Each database gets its own app
 * so it has a unique hostname (snoopgres-db-{name}.fly.dev) with reliable
 * TCP routing on port 5432.
 *
 * Docs: https://fly.io/docs/machines/api/apps-resource/
 */

/** Fly.io Machines API base URL. */
const FLY_API_BASE = 'https://api.machines.dev/v1';

/** Response shape from Fly.io Apps API (subset of fields we use). */
export interface FlyAppResponse {
  id: string;
  name: string;
  organization: {
    slug: string;
    name: string;
  };
  status: string;
}

/** Error thrown when a Fly.io Apps API call fails. */
export class FlyAppError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'FlyAppError';
    this.statusCode = statusCode;
  }
}

/** Get the Fly.io API token from environment. */
function getFlyToken(): string {
  const token = process.env['FLY_API_TOKEN'];
  if (!token) {
    throw new Error(
      'FLY_API_TOKEN environment variable is required for Fly.io app management',
    );
  }
  return token;
}

/**
 * Create a new Fly.io app.
 *
 * @param name - Globally unique app name (e.g., "snoopgres-db-mydb").
 * @param orgSlug - Fly.io organization slug to create the app under.
 * @param region - Fly.io region code (e.g., "iad", "sea"). Informational only
 *   — machines within the app are placed in regions individually.
 * @returns The created app object.
 * @throws {FlyAppError} On duplicate name (409) or other API errors.
 */
export async function createApp(
  name: string,
  orgSlug: string,
  region?: string,
): Promise<FlyAppResponse> {
  const token = getFlyToken();
  const url = `${FLY_API_BASE}/apps`;

  const body: Record<string, string> = {
    app_name: name,
    org_slug: orgSlug,
  };

  // Region is not part of the create payload per Fly docs, but we accept it
  // for forward compatibility if Fly adds region hints to app creation.
  if (region) {
    body['network'] = region;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const statusCode = response.status;
    let errorMessage: string;

    if (statusCode === 409) {
      errorMessage = `Fly.io app '${name}' already exists`;
    } else {
      errorMessage = `Fly.io Apps API error (${String(statusCode)})`;
      try {
        const errorBody = (await response.json()) as { error?: string };
        if (errorBody.error) {
          errorMessage = `Fly.io: ${errorBody.error}`;
        }
      } catch {
        // Ignore JSON parse errors on error responses.
      }
    }

    throw new FlyAppError(errorMessage, statusCode);
  }

  return (await response.json()) as FlyAppResponse;
}

/**
 * Delete a Fly.io app and all its machines.
 *
 * @param name - The app name to delete.
 * @throws {FlyAppError} On not-found (404) or other API errors.
 */
export async function deleteApp(name: string): Promise<void> {
  const token = getFlyToken();
  const url = `${FLY_API_BASE}/apps/${name}`;

  const response = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    const statusCode = response.status;
    let errorMessage: string;

    if (statusCode === 404) {
      errorMessage = `Fly.io app '${name}' not found`;
    } else {
      errorMessage = `Fly.io Apps API error (${String(statusCode)})`;
      try {
        const errorBody = (await response.json()) as { error?: string };
        if (errorBody.error) {
          errorMessage = `Fly.io: ${errorBody.error}`;
        }
      } catch {
        // Ignore JSON parse errors on error responses.
      }
    }

    throw new FlyAppError(errorMessage, statusCode);
  }
}

/**
 * Get details of a Fly.io app.
 *
 * @param name - The app name to look up.
 * @returns The app object.
 * @throws {FlyAppError} On not-found (404) or other API errors.
 */
export async function getApp(name: string): Promise<FlyAppResponse> {
  const token = getFlyToken();
  const url = `${FLY_API_BASE}/apps/${name}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    const statusCode = response.status;
    let errorMessage: string;

    if (statusCode === 404) {
      errorMessage = `Fly.io app '${name}' not found`;
    } else {
      errorMessage = `Fly.io Apps API error (${String(statusCode)})`;
      try {
        const errorBody = (await response.json()) as { error?: string };
        if (errorBody.error) {
          errorMessage = `Fly.io: ${errorBody.error}`;
        }
      } catch {
        // Ignore JSON parse errors on error responses.
      }
    }

    throw new FlyAppError(errorMessage, statusCode);
  }

  return (await response.json()) as FlyAppResponse;
}
