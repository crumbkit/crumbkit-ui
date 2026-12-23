/** A JSON value. */
export type Json = null | boolean | number | string | readonly Json[] | JsonObject;
/** A JSON object. */
export interface JsonObject {
    readonly [key: string]: Json;
}
export interface WrapOptions {
    /** The name of the component that holds the file's top-level schema. */
    readonly root: string;
    /** Whether each object type accepts keys the schema does not name. */
    readonly looseObjects?: boolean;
}
/**
 * Returns `schema`, one JSON Schema file, as an OpenAPI 3.1 document. Each
 * `$defs` entry, each anchored schema and the top-level schema becomes a
 * component. It throws, naming the place in the file, for a ref it cannot
 * resolve, for two components that would share a file name, for a schema that
 * kubb would misread and, with `looseObjects`, for a union that opening would
 * break.
 */
export declare function wrap(schema: Json, { root, looseObjects }: WrapOptions): JsonObject;
