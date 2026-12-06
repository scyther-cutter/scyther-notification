import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { renderEmail } from '../src/domain/emails';
import { decodeEvent } from '../src/domain/events';

const dir = join(import.meta.dir, '..', 'contracts');
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

const ajv = new Ajv2020({ allErrors: true, strictTypes: false });
addFormats(ajv);
for (const file of readdirSync(dir).filter((f) => f.endsWith('.schema.json'))) {
  ajv.addSchema(readJson(join(dir, file)));
}

const examples = readdirSync(join(dir, 'examples')).filter((f) => f.endsWith('.json'));
const schemaFor = (example: string) => example.replace(/\.json$/, '.v1.schema.json');

describe('contratos', () => {
  test.each(examples)('o exemplo %s passa no próprio schema', (example) => {
    const validate = ajv.getSchema(schemaFor(example));
    if (!validate) throw new Error(`schema não encontrado para ${example}`);

    const valid = validate(readJson(join(dir, 'examples', example)));
    expect(validate.errors ?? []).toEqual([]);
    expect(valid).toBe(true);
  });

  test.each(examples.filter((f) => f.startsWith('evt.video.') && !f.includes('started')))(
    'o handler real trata %s',
    (example) => {
      const event = decodeEvent(readFileSync(join(dir, 'examples', example)));
      const email = renderEmail(event, 'http://localhost:5173');

      expect(email.to).toBe(event.payload.userEmail);
      expect(email.subject.length).toBeGreaterThan(0);
    },
  );
});
