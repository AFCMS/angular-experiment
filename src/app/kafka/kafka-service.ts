import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { defer, type Observable } from 'rxjs';
import type { TopicInput } from '../api/kafka/define-topic';
import { registry } from '../api/kafka/registry';

type Registry = typeof registry;
type TopicName = keyof Registry;
type SendArgs = {
  [Topic in TopicName]: [topic: Topic, payload: TopicInput<Registry[Topic]>];
}[TopicName];

@Injectable({ providedIn: 'root' })
export class KafkaService {
  private readonly http = inject(HttpClient);

  send(...[topic, input]: SendArgs): Observable<string> {
    return defer(() => {
      if (!Object.hasOwn(registry, topic)) throw new Error(`Unknown Kafka topic "${topic}".`);

      const record = registry[topic].createRecord(input);
      return this.http.post(
        `/api/kafka/${encodeURIComponent(topic)}`,
        { records: [record] },
        {
          headers: { 'Content-Type': 'application/json' },
          responseType: 'text',
        },
      );
    });
  }
}
