import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, type Observable } from 'rxjs';
import { ZodError } from 'zod';
import { defineTopic } from '../api/kafka/define-topic';
import { MyTestTopicDefinition, type MyTestTopicRecord } from '../api/kafka/MyTestTopic';
import { KafkaService } from './kafka-service';

describe('KafkaService', () => {
  const endpoint = '/api/kafka/MyTestTopic';
  const order = { key: 'order-42', value: { status: 'PAID', expedited: true } } as const;
  const inventory = {
    key: 'sku-42',
    value: { availability: 'IN_STOCK', sellable: true, quantity: 12 },
  } as const;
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

  it('correlates topics with caller inputs and checks factory declarations', () => {
    expectTypeOf((record: MyTestTopicRecord) => {
      expectTypeOf(kafka.send('MyTestTopic', order)).toEqualTypeOf<Observable<string>>();
      kafka.send('MyTestTopic2', inventory);
      // @ts-expect-error Unknown topic.
      kafka.send('UnknownTopic', order);
      // @ts-expect-error The payload belongs to another topic.
      kafka.send('MyTestTopic', inventory);
      // @ts-expect-error The field is required and enum values are literal types.
      kafka.send('MyTestTopic', { key: 'order-42', value: { status: 'NEW' } });
      // @ts-expect-error Callers cannot supply a generated field even through a variable.
      kafka.send('MyTestTopic', record);

      expectTypeOf(MyTestTopicDefinition.createRecord(order)).toEqualTypeOf<MyTestTopicRecord>();
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        additionalProperties: false,
        properties: { timestampMs: { type: 'integer' } },
        required: ['timestampMs'],
      } as const;
      expectTypeOf<MyTestTopicRecord['value']['status']>().toEqualTypeOf<
        'CREATED' | 'PAID' | 'CANCELLED'
      >();
      defineTopic(schema, { factory: { timestampMs: () => 123 } });
      // @ts-expect-error Factories must be nested under the factory key.
      defineTopic(schema, { timestampMs: () => 123 });
      // @ts-expect-error A timestamp factory must return a number.
      defineTopic(schema, { factory: { timestampMs: () => '123' } });
      // @ts-expect-error A factory must be callable without arguments.
      defineTopic(schema, { factory: { timestampMs: (value: number) => value } });
      // @ts-expect-error A factory cannot be undefined.
      defineTopic(schema, { factory: { timestampMs: undefined } });
      const unrelatedFactory = { nonexistent: () => true };
      // @ts-expect-error Only declared top-level fields can be generated.
      defineTopic(schema, { factory: unrelatedFactory });
      const optionalFactory = {} as { timestampMs?: () => number };
      // @ts-expect-error Factory presence must be known to determine the caller input.
      defineTopic(schema, { factory: optionalFactory });
    }).toBeFunction();
  });

  it('posts the completed validator output in records and regenerates on each subscription', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1234);
    const send = kafka.send('MyTestTopic', order);
    http.expectNone(endpoint);

    const first = firstValueFrom(send);
    const request = http.expectOne({ method: 'POST', url: endpoint });
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    expect(request.request.body).toEqual({ records: [{ ...order, timestampMs: 1234 }] });
    request.flush('accepted');
    await expect(first).resolves.toBe('accepted');

    clock.mockReturnValue(5678);
    const second = firstValueFrom(send);
    const retry = http.expectOne({ method: 'POST', url: endpoint });
    expect(retry.request.body).toEqual({ records: [{ ...order, timestampMs: 5678 }] });
    retry.flush('');
    await expect(second).resolves.toBe('');
  });

  it('sends records for topics without factories unchanged', async () => {
    const response = firstValueFrom(kafka.send('MyTestTopic2', inventory));
    const request = http.expectOne({ method: 'POST', url: '/api/kafka/MyTestTopic2' });
    expect(request.request.body).toEqual({ records: [inventory] });
    request.flush('accepted');
    await expect(response).resolves.toBe('accepted');
  });

  it('does not send invalid input or invalid generated values', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Number.MAX_SAFE_INTEGER + 1);
    const invalidInput = { ...order, timestampMs: 0 };
    // @ts-expect-error Simulate untyped input containing a generated field.
    const rejected = firstValueFrom(kafka.send('MyTestTopic', invalidInput));
    await expect(rejected).rejects.toBeInstanceOf(ZodError);
    expect(clock).not.toHaveBeenCalled();

    await expect(firstValueFrom(kafka.send('MyTestTopic', order))).rejects.toBeInstanceOf(ZodError);
    expect(clock).toHaveBeenCalled();
    http.expectNone(endpoint);
  });
});
