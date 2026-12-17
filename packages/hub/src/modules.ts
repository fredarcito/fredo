// Saved modules (EXPERIMENTAL): views kept as apps for the dial. One JSON file
// per module in a folder (FileModuleStore), or in memory (tests, default hub).

import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Module, moduleIdFrom, type ModuleInput } from '@fredo/protocol';

/** What the store saves: the hub fills the view of a module given only a source. */
export type ModuleInputData = ModuleInput & { view: Module['view'] };

export interface ModuleStore {
  /** Every module, oldest first (the dial's order). */
  list(): Promise<Module[]>;
  /** Create, or replace the module with the same id (keeps its createdAt). */
  save(input: ModuleInputData): Promise<Module>;
  /** False if there was no such module. */
  remove(id: string): Promise<boolean>;
}

/** ~/.fredo, or $FREDO_HOME. */
export const fredoHome = (): string => process.env.FREDO_HOME ?? join(homedir(), '.fredo');

/** ~/.fredo/modules, or $FREDO_HOME/modules. */
export const defaultModulesDir = (): string => join(fredoHome(), 'modules');

const byAge = (a: Module, b: Module) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

function build(input: ModuleInputData, existing: Module | undefined, now = new Date().toISOString()): Module {
  const { id, ...rest } = input;
  return {
    ...rest,
    id: id ?? moduleIdFrom(input.name),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

export class MemoryModuleStore implements ModuleStore {
  private readonly modules = new Map<string, Module>();

  async list(): Promise<Module[]> {
    return [...this.modules.values()].sort(byAge);
  }

  async save(input: ModuleInputData): Promise<Module> {
    const id = input.id ?? moduleIdFrom(input.name);
    const module = build({ ...input, id }, this.modules.get(id));
    this.modules.set(id, module);
    return module;
  }

  async remove(id: string): Promise<boolean> {
    return this.modules.delete(id);
  }
}

export class FileModuleStore implements ModuleStore {
  readonly dir: string;

  constructor(dir: string = defaultModulesDir()) {
    this.dir = dir;
  }

  async list(): Promise<Module[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const modules: Module[] = [];
    for (const name of names.filter(n => n.endsWith('.json'))) {
      const parsed = Module.safeParse(await this.read(name.slice(0, -5)));
      // A file that no longer matches the catalog is skipped, not fatal.
      if (parsed.success) modules.push(parsed.data);
      else console.warn(`[fredo] skipped invalid module file ${name}`);
    }
    return modules.sort(byAge);
  }

  async save(input: ModuleInputData): Promise<Module> {
    const id = input.id ?? moduleIdFrom(input.name);
    const existing = Module.safeParse(await this.read(id));
    const module = build({ ...input, id }, existing.success ? existing.data : undefined);
    await mkdir(this.dir, { recursive: true });
    const tmp = join(this.dir, `.${id}.${process.pid}.tmp`);
    await writeFile(tmp, `${JSON.stringify(module, null, 2)}\n`);
    await rename(tmp, this.file(id));
    return module;
  }

  async remove(id: string): Promise<boolean> {
    if (!Module.shape.id.safeParse(id).success) return false;
    try {
      await rm(this.file(id));
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw err;
    }
  }

  private file(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  private async read(id: string): Promise<unknown> {
    try {
      return JSON.parse(await readFile(this.file(id), 'utf8'));
    } catch {
      return undefined;
    }
  }
}
