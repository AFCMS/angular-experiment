import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, type Observable } from 'rxjs';
import { $ZodError } from 'zod/v4/core';
import { MyTopicDefinition, type MyTopic } from './defs/MyTopic';
import { KafkaService } from './kafka-service';

describe('KafkaService', () => {
  const endpoint = '/api/kafka/my-topic';
  const input = { id: 9223372036854775807n, status: 'NEW', note: null } as const;
  let kafka: KafkaService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    kafka = TestBed.inject(KafkaService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.restoreAllMocks();
  });

  it('uses the registry to type the topic and its user payload', () => {
    expectTypeOf((fullPayload: MyTopic) => {
      expectTypeOf(kafka.send('MyTopic', input)).toEqualTypeOf<Observable<string>>();
      // @ts-expect-error The topic must be registered.
      kafka.send('UnknownTopic', input);
      // @ts-expect-error The payload must use the registered topic's field types.
      kafka.send('MyTopic', { ...input, id: 1 });
      // @ts-expect-error The service generates the timestamp.
      kafka.send('MyTopic', fullPayload);
    }).toBeFunction();
  });

  it('posts the completed record with exact long values on each subscription', async () => {
    const generate = vi
      .spyOn(MyTopicDefinition.options.timestamp, 'generate')
      .mockReturnValueOnce(1234n)
      .mockReturnValueOnce(5678n);
    const send = kafka.send('MyTopic', input);
    http.expectNone(endpoint);
    expect(generate).not.toHaveBeenCalled();

    const first = firstValueFrom(send);
    const request = http.expectOne({ method: 'POST', url: endpoint });
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    expect(request.request.body).toBe(
      '{"id":9223372036854775807,"status":"NEW","note":null,"timestamp":1234}',
    );
    request.flush('accepted');
    await expect(first).resolves.toBe('accepted');

    const second = firstValueFrom(send);
    const retry = http.expectOne({ method: 'POST', url: endpoint });
    expect(retry.request.body).toBe(
      '{"id":9223372036854775807,"status":"NEW","note":null,"timestamp":5678}',
    );
    retry.flush('');
    await expect(second).resolves.toBe('');
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('rejects invalid user or generated values before making a request', async () => {
    const generate = vi
      .spyOn(MyTopicDefinition.options.timestamp, 'generate')
      .mockReturnValue(2n ** 63n);
    await expect(
      firstValueFrom(kafka.send('MyTopic', { ...input, id: 2n ** 63n })),
    ).rejects.toBeInstanceOf($ZodError);
    expect(generate).not.toHaveBeenCalled();
    await expect(firstValueFrom(kafka.send('MyTopic', input))).rejects.toBeInstanceOf($ZodError);
    expect(generate).toHaveBeenCalledTimes(1);
    http.expectNone(endpoint);
  });
});
