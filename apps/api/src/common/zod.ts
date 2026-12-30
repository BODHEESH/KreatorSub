import { Body, Query, type PipeTransform } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';
import { AppError } from './errors.js';

class ZodPipe implements PipeTransform {
  constructor(private readonly schema: z.ZodType) {}
  transform(value: unknown) {
    const r = this.schema.safeParse(value ?? {});
    if (r.success) return r.data;
    const fields: Record<string, string> = {};
    for (const i of r.error.issues) fields[i.path.join('.') || 'body'] ??= i.message;
    throw new AppError(422, 'VALIDATION', Object.values(fields)[0] ?? 'Check the form and try again', fields);
  }
}

type AnyObject = { properties?: Record<string, object>; required?: string[] };
const toSchema = (schema: z.ZodType) => {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, {
    io: 'input',
    target: 'openapi-3.0',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  return rest as AnyObject;
};
const document = (decorator: MethodDecorator, target: object, key: string | symbol) =>
  decorator(target, key, Object.getOwnPropertyDescriptor(target, key)!);

/** Validate the body and describe it in OpenAPI from the same schema. */
export const ZBody =
  (schema: z.ZodType): ParameterDecorator =>
  (target, key, index) => {
    Body(new ZodPipe(schema))(target, key, index);
    document(ApiBody({ schema: toSchema(schema) as never }), target, key!);
  };
export const ZQuery =
  (schema: z.ZodObject): ParameterDecorator =>
  (target, key, index) => {
    Query(new ZodPipe(schema))(target, key, index);
    const s = toSchema(schema);
    for (const [name, prop] of Object.entries(s.properties ?? {})) {
      document(
        ApiQuery({ name, required: s.required?.includes(name) ?? false, schema: prop as never }),
        target,
        key!,
      );
    }
  };
