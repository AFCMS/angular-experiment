import * as z from 'zod';

export type EndpointMethod = 'get' | 'post' | 'put' | 'delete';

type URLValue = string | number | boolean;
type PathSchema = z.ZodType<Record<string, URLValue>>;
type EndpointSchemas = {
  path?: PathSchema;
  query?: z.ZodType<Record<string, URLValue | readonly URLValue[] | undefined>>;
  body?: z.ZodType;
  response: z.ZodType;
};

export type EndpointDefinition = {
  [Method in EndpointMethod]?: EndpointSchemas &
    (Method extends 'get' ? { body?: z.ZodType<undefined> } : { body: z.ZodType });
};

type PathKeys<Endpoint extends string> = Endpoint extends `${string}{${infer Key}}${infer Rest}`
  ? Key | PathKeys<Rest>
  : never;

// The Zod object shape supplies completions inside z.strictObject({...}).
// Other schema types, including transforms, are checked by their parsed output.
type ContextualPath<Endpoint extends string> =
  PathSchema | z.ZodObject<{ [Key in PathKeys<Endpoint>]: z.ZodType<URLValue> }>;

type ContextualDefinition<Endpoint extends string> = {
  [Method in EndpointMethod]?: NonNullable<EndpointDefinition[Method]> &
    ([PathKeys<Endpoint>] extends [never]
      ? { path?: ContextualPath<Endpoint> }
      : { path: ContextualPath<Endpoint> });
};

// An empty strict Zod object has no fields despite its string index signature.
type ParsedPathKeys<Path> = Path extends Record<string, never> ? never : keyof Path;

type CheckedPath<Endpoint extends string, Schemas> = Schemas extends {
  path: infer Path extends PathSchema;
}
  ? z.output<Path> extends Record<PathKeys<Endpoint>, URLValue>
    ? Exclude<ParsedPathKeys<z.output<Path>>, PathKeys<Endpoint>> extends never
      ? PathKeys<Endpoint> extends ParsedPathKeys<z.output<Path>>
        ? Schemas
        : never
      : never
    : never
  : Schemas;

type CheckPath<Endpoint extends string, Schemas> = [Extract<Schemas, EndpointSchemas>] extends [
  CheckedPath<Endpoint, Schemas>,
]
  ? unknown
  : { path: never };

type RegistryChecks<Entries> = {
  [Endpoint in keyof Entries]: Endpoint extends `/${string}`
    ? {
        [Method in keyof Entries[Endpoint]]: Method extends EndpointMethod
          ? CheckPath<Endpoint, Entries[Endpoint][Method]>
          : never;
      }
    : never;
};

export function defineRegistry<
  const Endpoint extends `/${string}`,
  const Entries extends Record<Endpoint, EndpointDefinition>,
>(
  entries: { [Route in Endpoint]: ContextualDefinition<Route> } & Entries &
    NoInfer<RegistryChecks<Entries>>,
): Entries {
  return entries;
}

export const Registry = defineRegistry({
  '/ma/route': {
    get: {
      response: z.array(z.strictObject({ routeId: z.string() })),
    },
  },
  '/ma/route/{routeId}/stop': {
    get: {
      path: z.strictObject({ routeId: z.string().min(1) }),
      query: z.strictObject({ count: z.int().optional() }),
      response: z.array(z.strictObject({ stopId: z.string(), timestamp: z.number() })),
    },
    post: {
      path: z.strictObject({
        routeId: z.string().min(1),
      }),
      query: z.strictObject({
        count: z.int().optional(),
      }),
      body: z.strictObject({
        stopId: z.string(),
        timestamp: z.number(),
      }),
      response: z.undefined(),
    },
  },
});

type RestRegistry = typeof Registry;
type RegistryEndpoint = keyof RestRegistry;
type SchemasFor<
  Endpoint extends RegistryEndpoint,
  Method extends keyof RestRegistry[Endpoint],
> = Extract<RestRegistry[Endpoint][Method], EndpointSchemas>;

type UrlParam<Schemas extends EndpointSchemas, Key extends 'path' | 'query'> =
  Schemas extends Record<Key, infer Schema extends z.ZodType>
    ? { [Name in Key]: z.input<Schema> }
    : { [Name in Key]?: never };

type BodyParam<Schemas extends EndpointSchemas> = Schemas extends {
  body: infer Schema extends z.ZodType;
}
  ? undefined extends z.input<Schema>
    ? { body?: z.input<Schema> }
    : { body: z.input<Schema> }
  : { body?: never };

type RestParams<Schemas extends EndpointSchemas, WithBody extends boolean> = UrlParam<
  Schemas,
  'path'
> &
  UrlParam<Schemas, 'query'> &
  (WithBody extends true ? BodyParam<Schemas> : unknown);

type ParamsArg<Params> = {} extends Params ? [params?: Params] : [params: Params];

// A union of tuples preserves the correlation between the method, endpoint and params.
export type RestArgs<WithBody extends boolean> = {
  [Endpoint in RegistryEndpoint]: {
    [Method in keyof RestRegistry[Endpoint]]: [
      method: Method,
      endpoint: Endpoint,
      ...ParamsArg<RestParams<SchemasFor<Endpoint, Method>, WithBody>>,
    ];
  }[keyof RestRegistry[Endpoint]];
}[RegistryEndpoint];

export type RestResult<Args extends RestArgs<true>> = Args extends [
  infer Method,
  infer Endpoint extends RegistryEndpoint,
  ...unknown[],
]
  ? Method extends keyof RestRegistry[Endpoint]
    ? z.output<SchemasFor<Endpoint, Method>['response']>
    : never
  : never;

function getSchemas(method: EndpointMethod, endpoint: RegistryEndpoint): EndpointSchemas {
  const definition: EndpointDefinition | undefined = Registry[endpoint];
  const schemas = definition?.[method];
  if (!schemas) throw new TypeError(`Unregistered REST operation: ${method} ${endpoint}`);
  return schemas;
}

const omittedUrlParams = z.undefined().transform((): Record<string, never> => ({}));

export function buildRoute(...[method, endpoint, params]: RestArgs<false>): string {
  const schemas = getSchemas(method, endpoint);
  const path = (schemas.path ?? omittedUrlParams).parse(params?.path);
  const query = (schemas.query ?? omittedUrlParams).parse(params?.query);
  const pathname = endpoint.replace(/\{([^{}]+)\}/g, (_, key: string) =>
    encodeURIComponent(String(path[key])),
  );

  // The URL parser would remove these segments and change the requested route.
  if (/(?:^|\/)\.{1,2}(?:\/|$)/.test(pathname)) {
    throw new TypeError('REST routes cannot contain dot segments.');
  }

  // Only the path and query are returned; this origin is never used for a request.
  const url = new URL('https://route.invalid');
  url.pathname = pathname;
  for (const [key, values] of Object.entries(query)) {
    if (values === undefined) continue;
    for (const value of Array.isArray(values) ? values : [values]) {
      url.searchParams.append(key, String(value));
    }
  }
  return url.pathname + url.search;
}

export async function prepareRestRequest(...args: RestArgs<true>) {
  const [method, endpoint, params] = args;
  const route = buildRoute(...args);
  const schemas = getSchemas(method, endpoint);
  const body = await schemas.body?.parseAsync(params?.body);
  const options =
    body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };

  return {
    route,
    method: method.toUpperCase(),
    options,
    parseResponse(content: string | null) {
      const payload: unknown = content ? JSON.parse(content) : undefined;
      return schemas.response.parseAsync(payload);
    },
  };
}

export function fetchRest<Args extends RestArgs<true>>(...args: Args): Promise<RestResult<Args>>;
export async function fetchRest(...args: RestArgs<true>): Promise<unknown> {
  const { route, method, options, parseResponse } = await prepareRestRequest(...args);
  const response = await fetch(route, { method, ...options });
  if (!response.ok) throw new Error(`REST ${method} ${route}: HTTP ${response.status}`);
  return parseResponse(await response.text());
}

export { fetchRest as fetchREST };
