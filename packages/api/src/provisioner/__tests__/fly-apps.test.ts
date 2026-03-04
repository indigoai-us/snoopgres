import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApp, deleteApp, getApp, FlyAppError } from '../fly-apps.js';

/**
 * Unit tests for the Fly.io Apps CRUD helpers.
 *
 * Uses global fetch mocking to simulate Fly.io API responses
 * without making real network calls.
 */

// Mock fetch globally
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('fly-apps', () => {
  beforeEach(() => {
    vi.stubEnv('FLY_API_TOKEN', 'test-token-abc123');
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // ── createApp ──────────────────────────────────────────────────

  describe('createApp', () => {
    it('should create an app successfully', async () => {
      const mockResponse = {
        id: 'app-id-123',
        name: 'snoopgres-db-mydb',
        organization: { slug: 'personal', name: 'Personal' },
        status: 'pending',
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await createApp('snoopgres-db-mydb', 'personal', 'iad');

      expect(result).toEqual(mockResponse);
      expect(mockFetch).toHaveBeenCalledOnce();

      const [url, options] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.machines.dev/v1/apps');
      expect(options.method).toBe('POST');
      expect(options.headers).toEqual({
        Authorization: 'Bearer test-token-abc123',
        'Content-Type': 'application/json',
      });

      const body = JSON.parse(options.body as string) as Record<string, string>;
      expect(body['app_name']).toBe('snoopgres-db-mydb');
      expect(body['org_slug']).toBe('personal');
    });

    it('should create an app without region', async () => {
      const mockResponse = {
        id: 'app-id-456',
        name: 'snoopgres-db-test',
        organization: { slug: 'personal', name: 'Personal' },
        status: 'pending',
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: () => Promise.resolve(mockResponse),
      });

      await createApp('snoopgres-db-test', 'personal');

      const [, options] = mockFetch.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(options.body as string) as Record<string, string>;
      expect(body['network']).toBeUndefined();
    });

    it('should throw FlyAppError with 409 on duplicate app name', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: () => Promise.resolve({ error: 'App already exists' }),
      });

      try {
        await createApp('snoopgres-db-existing', 'personal');
        expect.unreachable('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(FlyAppError);
        const flyErr = err as FlyAppError;
        expect(flyErr.statusCode).toBe(409);
        expect(flyErr.message).toContain('already exists');
      }
    });

    it('should throw FlyAppError on generic API error', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: () => Promise.resolve({ error: 'Internal server error' }),
      });

      await expect(
        createApp('snoopgres-db-fail', 'personal'),
      ).rejects.toThrow(FlyAppError);
    });

    it('should handle non-JSON error responses', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 502,
        json: () => Promise.reject(new Error('Not JSON')),
      });

      try {
        await createApp('snoopgres-db-badgateway', 'personal');
        expect.unreachable('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(FlyAppError);
        const flyErr = err as FlyAppError;
        expect(flyErr.statusCode).toBe(502);
        expect(flyErr.message).toContain('502');
      }
    });

    it('should throw if FLY_API_TOKEN is missing', async () => {
      vi.stubEnv('FLY_API_TOKEN', '');
      delete process.env['FLY_API_TOKEN'];

      await expect(
        createApp('snoopgres-db-notoken', 'personal'),
      ).rejects.toThrow('FLY_API_TOKEN');
    });
  });

  // ── deleteApp ──────────────────────────────────────────────────

  describe('deleteApp', () => {
    it('should delete an app successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
      });

      await expect(deleteApp('snoopgres-db-mydb')).resolves.toBeUndefined();

      const [url, options] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.machines.dev/v1/apps/snoopgres-db-mydb');
      expect(options.method).toBe('DELETE');
      expect(options.headers).toEqual({
        Authorization: 'Bearer test-token-abc123',
      });
    });

    it('should throw FlyAppError with 404 on not-found', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: () => Promise.resolve({ error: 'not found' }),
      });

      try {
        await deleteApp('snoopgres-db-ghost');
        expect.unreachable('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(FlyAppError);
        const flyErr = err as FlyAppError;
        expect(flyErr.statusCode).toBe(404);
        expect(flyErr.message).toContain('not found');
      }
    });

    it('should throw FlyAppError on generic error', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: () => Promise.resolve({ error: 'server error' }),
      });

      await expect(deleteApp('snoopgres-db-fail')).rejects.toThrow(
        FlyAppError,
      );
    });

    it('should handle non-JSON error responses', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: () => Promise.reject(new Error('Not JSON')),
      });

      await expect(deleteApp('snoopgres-db-503')).rejects.toThrow(FlyAppError);
    });
  });

  // ── getApp ─────────────────────────────────────────────────────

  describe('getApp', () => {
    it('should get an app successfully', async () => {
      const mockResponse = {
        id: 'app-id-789',
        name: 'snoopgres-db-mydb',
        organization: { slug: 'personal', name: 'Personal' },
        status: 'deployed',
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await getApp('snoopgres-db-mydb');

      expect(result).toEqual(mockResponse);

      const [url, options] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.machines.dev/v1/apps/snoopgres-db-mydb');
      expect(options.method).toBe('GET');
    });

    it('should throw FlyAppError with 404 on not-found', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: () => Promise.resolve({ error: 'not found' }),
      });

      try {
        await getApp('snoopgres-db-ghost');
        expect.unreachable('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(FlyAppError);
        const flyErr = err as FlyAppError;
        expect(flyErr.statusCode).toBe(404);
        expect(flyErr.message).toContain('not found');
      }
    });

    it('should throw FlyAppError on generic error', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: () => Promise.resolve({ error: 'forbidden' }),
      });

      await expect(getApp('snoopgres-db-forbidden')).rejects.toThrow(
        FlyAppError,
      );
    });

    it('should handle non-JSON error responses', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: () => Promise.reject(new Error('Not JSON')),
      });

      await expect(getApp('snoopgres-db-500')).rejects.toThrow(FlyAppError);
    });
  });
});
