import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { defer, switchMap, type Observable } from 'rxjs';
import { prepareRestRequest, type RestArgs, type RestResult } from './core';

@Injectable({ providedIn: 'root' })
export class RestService {
  private readonly http = inject(HttpClient);

  request<Args extends RestArgs<true>>(...args: Args): Observable<RestResult<Args>>;
  request(...args: RestArgs<true>): Observable<unknown> {
    return defer(() => prepareRestRequest(...args)).pipe(
      switchMap(({ route, method, options, parseResponse }) =>
        this.http
          .request(method, route, { ...options, responseType: 'text' })
          .pipe(switchMap(parseResponse)),
      ),
    );
  }
}
