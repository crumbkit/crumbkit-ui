import type { UserConfig } from "kubb";
/** What `wireTypes` generates. Each path starts at the folder where kubb runs. */
export interface WireTypes {
    /** The JSON Schema 2020-12 file. */
    readonly schema: string;
    /** The name of the file's top-level type, such as "Shelf" for `shelfSchema`. */
    readonly root: string;
    /** A folder that holds nothing else, because kubb deletes every other file in it. */
    readonly output: string;
    /** The module that each generated file imports `z` from, written as it is given. */
    readonly importPath: string;
    /** Whether objects accept and drop keys the schema does not name. The default is false. */
    readonly looseObjects?: boolean;
}
/**
 * Returns the kubb config entry that writes one zod schema per type of a
 * JSON Schema file. It throws when it cannot read the file, and for a schema
 * that `wrap` refuses, so kubb exits with 1 before it writes any file.
 */
export declare function wireTypes(options: WireTypes): UserConfig;
