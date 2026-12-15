import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import * as z from 'zod';
import { buildRoute, defineRegistry, fetchRest } from './core';

describe('REST registry', () => {
  const endpoint = '/ma/route/{routeId}/stop';
  const params = {
    path: { routeId: 'a/b ?#é' },
    query: { count: 0 },
    body: { stopId: 'stop-42', timestamp: 1234 },
  };
  const pathname = '/ma/route/a%2Fb%20%3F%23%C3%A9/stop';

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('derives the method, endpoint, input and response types from the registry', () => {
    expectTypeOf(() => {
      expectTypeOf(fetchRest('post', endpoint, params)).toEqualTypeOf<Promise<undefined>>();
      expectTypeOf(
        fetchRest('get', endpoint, { path: params.path, query: params.query }),
      ).toEqualTypeOf<Promise<{ stopId: string; timestamp: number }[]>>();
      expectTypeOf(fetchRest('get', '/ma/route')).toEqualTypeOf<Promise<{ routeId: string }[]>>();
      // @ts-expect-error This operation does not accept query parameters.
      fetchRest('get', '/ma/route', { query: params.query });
      // @ts-expect-error This operation requires path and query parameters.
      fetchRest('get', endpoint);
      // @ts-expect-error PUT is not registered for this endpoint.
      fetchRest('put', endpoint, params);
      // @ts-expect-error The GET operation does not accept a request body.
      fetchRest('get', endpoint, params);
      // @ts-expect-error The route is not registered.
      fetchRest('post', '/unknown', params);
      // @ts-expect-error This operation requires a body.
      fetchRest('post', endpoint, { path: params.path, query: params.query });
      // @ts-expect-error The query schema requires a number.
      fetchRest('post', endpoint, { ...params, query: { count: '1' } });
      // @ts-expect-error The path schema requires routeId.
      buildRoute('post', endpoint, { path: {}, query: {} });
    }).toBeFunction();
  });

  it('checks that each path schema matches its URL parameters', () => {
    expectTypeOf(() => {
      const get = { response: z.string() };

      defineRegistry({
        '/routes/{routeId}': { get: { ...get, path: z.strictObject({ routeId: z.string() }) } },
      });
      defineRegistry({
        // @ts-expect-error The URL has a placeholder, so the path schema is required.
        '/routes/{routeId}': { get },
      });
      defineRegistry({
        // @ts-expect-error The URL requires a routeId in the path schema.
        '/routes/{routeId}': { get: { ...get, path: z.strictObject({}) } },
      });
      defineRegistry({
        // @ts-expect-error The path schema has a key that is absent from the URL.
        '/routes': { get: { ...get, path: z.strictObject({ routeId: z.string() }) } },
      });
    }).toBeFunction();
  });

  it('encodes path parameters and omits absent query values', () => {
    expect(buildRoute('post', endpoint, params)).toBe(`${pathname}?count=0`);
    expect(buildRoute('post', endpoint, { path: params.path, query: { count: undefined } })).toBe(
      pathname,
    );
  });

  it('fetches a route with no path or query parameters', async () => {
    const routes = [{ routeId: 'route-42' }];
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(routes));

    expect(buildRoute('get', '/ma/route')).toBe('/ma/route');
    await expect(fetchRest('get', '/ma/route')).resolves.toEqual(routes);
    expect(fetch).toHaveBeenCalledWith('/ma/route', { method: 'GET' });
  });

  it('validates path and query before a request is sent', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null));
    expect(() => buildRoute('post', endpoint, { ...params, path: { routeId: '' } })).toThrow(
      z.ZodError,
    );
    expect(() => buildRoute('post', endpoint, { ...params, path: { routeId: '..' } })).toThrow(
      TypeError,
    );
    await expect(fetchRest('post', endpoint, { ...params, query: { count: 0.5 } })).rejects.toThrow(
      z.ZodError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the validated body and rejects a response that does not match the schema', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ unexpected: true }));

    await expect(fetchRest('post', endpoint, params)).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(`${pathname}?count=0`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params.body),
    });
    await expect(fetchRest('post', endpoint, params)).rejects.toThrow(z.ZodError);
  });

  it('sends GET without a body and validates the JSON response', async () => {
    const stops = [{ stopId: 'stop-42', timestamp: 1234 }];
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(stops))
      .mockResolvedValueOnce(Response.json([{ stopId: 'stop-42' }]));
    const routeParams = { path: params.path, query: params.query };

    await expect(fetchRest('get', endpoint, routeParams)).resolves.toEqual(stops);
    expect(fetch).toHaveBeenCalledWith(`${pathname}?count=0`, { method: 'GET' });
    await expect(fetchRest('get', endpoint, routeParams)).rejects.toThrow(z.ZodError);
  });
});
