/**
 * MongoDB repositories (used when MONGODB_URI is set). Payloads are stored as validated
 * JSON; the unique index on `id` plus insert-only semantics keeps market data immutable.
 */
import mongoose, { Schema, type Connection, type Model } from 'mongoose';
import type {
  BondRepository,
  HistoryRepository,
  InsertResult,
  PricingRecord,
  Repositories,
  SnapshotRepository,
  StoredBond,
  StoredSnapshot,
} from './types.js';

const snapshotSchema = new Schema<StoredSnapshot>(
  {
    id: { type: String, required: true, unique: true },
    contentHash: { type: String, required: true },
    asOf: { type: String, required: true, index: true },
    source: { type: String, required: true },
    description: { type: String, default: '' },
    curveIds: { type: [String], default: [] },
    createdAt: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
  },
  { versionKey: false },
);

const bondSchema = new Schema<StoredBond>(
  {
    id: { type: String, required: true, unique: true },
    contentHash: { type: String, required: true },
    createdAt: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
  },
  { versionKey: false },
);

const historySchema = new Schema<PricingRecord>(
  {
    requestType: String,
    bondId: { type: String, default: null, index: true },
    method: String,
    settlementDate: { type: String, default: null },
    cleanPrice: { type: String, default: null },
    dirtyPrice: { type: String, default: null },
    yield: { type: String, default: null },
    snapshotId: { type: String, default: null },
    itemCount: Number,
    failedCount: Number,
    inputHash: String,
    computeMicros: Number,
    pricedAt: { type: String, index: true },
  },
  { versionKey: false, capped: { size: 64 * 1024 * 1024, max: 100_000 } },
);

const strip = <T>(doc: unknown): T => {
  const { _id, ...rest } = doc as { _id?: unknown } & T;
  void _id;
  return rest as T;
};

function insertOnly<T extends { id: string; contentHash: string }>(model: Model<T>) {
  return {
    async insert(item: T): Promise<InsertResult<T>> {
      try {
        await model.create(item);
        return { status: 'CREATED', record: item };
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error; // duplicate key
        const existing = strip<T>(await model.findOne({ id: item.id }).lean());
        return { status: existing.contentHash === item.contentHash ? 'EXISTS' : 'CONFLICT', record: existing };
      }
    },
    async get(id: string): Promise<T | null> {
      const doc = await model.findOne({ id }).lean();
      return doc ? strip<T>(doc) : null;
    },
    async list(limit: number): Promise<T[]> {
      const docs = await model.find().sort({ createdAt: -1, id: 1 }).limit(limit).lean();
      return docs.map((d) => strip<T>(d));
    },
  };
}

export async function createMongoRepositories(uri: string): Promise<Repositories> {
  const connection: Connection = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 10_000 }).asPromise();
  const Snapshots = connection.model<StoredSnapshot>('MarketSnapshot', snapshotSchema);
  const Bonds = connection.model<StoredBond>('Bond', bondSchema);
  const History = connection.model<PricingRecord>('PricingHistory', historySchema);
  await Promise.all([Snapshots.init(), Bonds.init(), History.init()]);

  const history: HistoryRepository = {
    async append(record) {
      await History.create(record);
    },
    async list(limit) {
      const docs = await History.find().sort({ $natural: -1 }).limit(limit).lean();
      return docs.map((d) => strip<PricingRecord>(d));
    },
  };
  return {
    kind: 'mongo',
    snapshots: insertOnly(Snapshots) satisfies SnapshotRepository,
    bonds: insertOnly(Bonds) satisfies BondRepository,
    history,
    close: () => connection.close(),
  };
}
