import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, type Observable } from 'rxjs';
import { ZodError } from 'zod';
import { RestService } from './rest-service';

describe('RestService', () => {
  const endpoint = '/ma/route/{routeId}/stop';
  const url = '/ma/route/a%2Fb/stop?count=0';
  const params = { path: { routeId: 'a/b' }, query: { count: 0 } };
  const stop = { stopId: 'stop-42', timestamp: 1234 };
  let rest: RestService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    rest = TestBed.inject(RestService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends a GET on subscription and parses the typed response', async () => {
    const request = rest.request('get', endpoint, params);
    expectTypeOf(request).toEqualTypeOf<Observable<(typeof stop)[]>>();
    http.expectNone(() => true);

    const result = firstValueFrom(request);
    const get = await vi.waitFor(() => http.expectOne({ method: 'GET', url }));
    expect(get.request.body).toBeNull();
    get.flush(JSON.stringify([stop]));
    await expect(result).resolves.toEqual([stop]);
  });

  it('requests a static route without a params argument', async () => {
    const request = rest.request('get', '/ma/route');
    expectTypeOf(request).toEqualTypeOf<Observable<{ routeId: string }[]>>();

    const result = firstValueFrom(request);
    const get = await vi.waitFor(() => http.expectOne({ method: 'GET', url: '/ma/route' }));
    get.flush('[{"routeId":"route-42"}]');
    await expect(result).resolves.toEqual([{ routeId: 'route-42' }]);
  });

  it('sends the validated JSON body and handles a 204 response', async () => {
    const result = firstValueFrom(rest.request('post', endpoint, { ...params, body: stop }));
    const post = await vi.waitFor(() => http.expectOne({ method: 'POST', url }));
    expect(post.request.body).toBe(JSON.stringify(stop));
    expect(post.request.headers.get('Content-Type')).toBe('application/json');
    post.flush(null, { status: 204, statusText: 'No Content' });
    await expect(result).resolves.toBeUndefined();
  });

  it('reports validation errors through the observable', async () => {
    const invalid = rest.request('get', endpoint, { ...params, query: { count: 0.5 } });
    await expect(firstValueFrom(invalid)).rejects.toBeInstanceOf(ZodError);
    http.expectNone(() => true);

    const result = firstValueFrom(rest.request('get', endpoint, params));
    const get = await vi.waitFor(() => http.expectOne({ method: 'GET', url }));
    get.flush('[{"stopId":"stop-42"}]');
    await expect(result).rejects.toBeInstanceOf(ZodError);
  });
});
