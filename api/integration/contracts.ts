import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ValidateFunction } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import type { FastifyInstance } from 'fastify';

const ajv = new Ajv2020({ strict: false });
formats.default(ajv);
const spec = JSON.parse(readFileSync('contracts/openapi.json', 'utf8'));
const pending = new Set<string>();
const invalid = new Set<string>();
const validators = new Map<string, ValidateFunction>();
for (const path of Object.keys(spec.paths))
  for (const method of Object.keys(spec.paths[path])) {
    pending.add(`${method} ${path}`);
  }
// Validate the serialized wire data, including optional fields that Fastify may
// remove. Only route templates can appear in failures.
export function checkContracts(app: FastifyInstance) {
  app.addHook('onSend', async (req, res, payload) => {
    const path = req.routeOptions.url?.replace(/:(\w+)/g, '{$1}');
    if (!path || res.statusCode >= 300 || req.method === 'HEAD') return payload;
    const method = req.method.toLowerCase();
    const key = `${method} ${path}`;
    const mime = String(res.getHeader('content-type')).split(';')[0] ?? '';
    const name = `${key} ${res.statusCode} ${mime}`;
    const schema = spec.paths[path]?.[method]?.responses[res.statusCode]?.content[mime]?.schema;
    try {
      if (!schema) throw Error();
      const validate = validators.get(name) ?? ajv.compile(schema);
      validators.set(name, validate);
      const body = mime === 'application/json' ? JSON.parse(String(payload)) : String(payload);
      if (!validate(body)) throw Error();
      pending.delete(key);
    } catch {
      invalid.add(name);
    }
    return payload;
  });
}
export function verifyCoverage() {
  assert.deepEqual([...invalid], [], `Response schema mismatch: ${[...invalid].join(', ')}`);
  assert.deepEqual([...pending], [], `Missing successful response: ${[...pending].join(', ')}`);
}
