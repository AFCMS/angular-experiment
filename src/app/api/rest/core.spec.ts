import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { buildRoute, fetchRest } from './core';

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
      // @ts-expect-error GET is not registered for this endpoint.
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

  it('encodes path parameters and omits absent query values', () => {
    expect(buildRoute('post', endpoint, params)).toBe(`${pathname}?count=0`);
    expect(buildRoute('post', endpoint, { path: params.path, query: { count: undefined } })).toBe(
      pathname,
    );
  });

  it('validates path and query before a request is sent', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null));
    expect(() => buildRoute('post', endpoint, { ...params, path: { routeId: '' } })).toThrow(
      ZodError,
    );
    expect(() => buildRoute('post', endpoint, { ...params, path: { routeId: '..' } })).toThrow(
      TypeError,
    );
    await expect(fetchRest('post', endpoint, { ...params, query: { count: 0.5 } })).rejects.toThrow(
      ZodError,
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
    await expect(fetchRest('post', endpoint, params)).rejects.toThrow(ZodError);
  });
});
