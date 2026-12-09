import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { defer, type Observable } from 'rxjs';
import { completeKafkaPayload, type KafkaUserPayload } from './core';
import { registry } from './defs/registry';
import { serializeRelayJson } from './kafka-cell-utils';

type Registry = typeof registry;
type TopicName = keyof Registry;
type SendArgs = {
  [Topic in TopicName]: [topic: Topic, payload: KafkaUserPayload<Registry[Topic]>];
}[TopicName];

const relayTopicNames = new Map<TopicName, string>([['MyTopic', 'my-topic']]);

@Injectable({ providedIn: 'root' })
export class KafkaService {
  private readonly http = inject(HttpClient);

  send(...[topic, input]: SendArgs): Observable<string> {
    return defer(() => {
      if (!Object.hasOwn(registry, topic)) throw new Error(`Unknown Kafka topic "${topic}".`);

      const payload = completeKafkaPayload(registry[topic], input);
      const relayTopic = relayTopicNames.get(topic) ?? topic;
      return this.http.post(
        `/api/kafka/${encodeURIComponent(relayTopic)}`,
        serializeRelayJson(payload),
        {
          headers: { 'Content-Type': 'application/json' },
          responseType: 'text',
        },
      );
    });
  }
}
