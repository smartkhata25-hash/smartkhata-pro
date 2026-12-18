/** Contracts for future operation implementations. No adapter is registered by this file. */
export type Id = string;
export type Decimal = string;
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type Environment = "cloud" | "desktop" | "lan";
export type Module = "trading" | "travel" | "weaving" | "installments";

export interface ExecutionContext {
  readonly tenantId: Id;
  readonly actorId: Id;
  readonly clientDeviceId: Id | null;
  readonly authorityHolderId: Id | null;
  readonly authorityEpoch: number | null;
  readonly accountingDomainId: Id;
  readonly environment: Environment;
  readonly mode: "online" | "offline";
}

export interface ExpectedVersion {
  readonly recordId: Id;
  readonly version: number;
}

export interface Command<Payload extends Json = Json> extends ExecutionContext {
  readonly module: Module;
  readonly type: string;
  readonly commandId: Id;
  readonly documentId: Id;
  readonly idempotencyKey: string;
  readonly protocolVersion: number;
  readonly schemaVersion: number;
  readonly ruleVersion: string;
  readonly businessDate: string;
  readonly localSequence?: number;
  readonly expectedVersions: readonly ExpectedVersion[];
  readonly dependencies: readonly Id[];
  readonly numberAllocation?: { readonly seriesId: Id; readonly allocationId: Id; readonly number: string };
  readonly payload: Payload;
  readonly payloadHash: string;
}

export interface JournalEffect {
  readonly effectId: Id;
  readonly kind: string;
  readonly lines: readonly {
    readonly accountId: Id;
    readonly side: "debit" | "credit";
    readonly amount: Decimal;
    readonly currency: string;
  }[];
}

export interface StockEffect {
  readonly effectId: Id;
  readonly itemId: Id;
  readonly locationId: Id | null;
  readonly lotId?: Id;
  readonly direction: "in" | "out";
  readonly quantity: Decimal;
  readonly unit: string;
  readonly unitCost?: Decimal;
}

export interface AccountingEffects<DomainEffects = unknown> {
  readonly journals: readonly JournalEffect[];
  readonly stock: readonly StockEffect[];
  readonly domain: DomainEffects;
}

export type CommittedResult<Value> = {
  readonly status: "committed" | "replayed";
  readonly commandId: Id;
  readonly documentId: Id;
  readonly value: Value;
};

export type FailedResult = {
  readonly status: "rejected" | "retryable" | "unresolved";
  readonly code: string;
  readonly retryable: boolean;
  readonly message: string;
};

/** Transaction-scoped methods. A Mongo session or a SQLite handle stays inside the adapter. */
export interface Transaction<State, Document, DomainEffects, Value> {
  loadState(): Promise<State>;
  /** Fail on stale versions or invariant violations. The write and guard share this transaction. */
  applyGuardedUpdates(expected: readonly ExpectedVersion[], effects: DomainEffects): Promise<void>;
  /** Uses database-enforced (tenant, operation, idempotencyKey) uniqueness. */
  claimIdentity(): Promise<{ status: "new" } | { status: "existing"; requestFingerprint: string; receipt: CommittedResult<Value> }>;
  persistDocument(document: Document): Promise<void>;
  persistAccountingEffects(effects: AccountingEffects<DomainEffects>): Promise<void>;
  persistReceipt(receipt: CommittedResult<Value>): Promise<void>;
}

export interface OperationStorage<Payload extends Json, State, Document, DomainEffects, Value> {
  readonly capabilities: {
    readonly atomicTransactions: true;
    readonly uniqueIdentity: true;
    readonly guardedWrites: true;
  };
  /** Commit all operations or abort. The callback may be rerun. Resolve only after commit. */
  transact(command: Command<Payload>, work: (
    transaction: Transaction<State, Document, DomainEffects, Value>,
  ) => Promise<CommittedResult<Value>>): Promise<CommittedResult<Value>>;
  /** Read the durable receipt after uncertain commit; absence does not prove rollback. */
  findReceipt(command: Command<Payload>): Promise<CommittedResult<Value> | null>;
}

export interface OperationRules<Payload extends Json, Normalized, State, Document, DomainEffects, Value> {
  normalize(payload: Payload): Normalized;
  validate(input: Normalized, state: Readonly<State>, command: Command<Payload>): void;
  calculate(input: Normalized, state: Readonly<State>, command: Command<Payload>): {
    document: Document;
    effects: AccountingEffects<DomainEffects>;
    result: Value;
  };
}
