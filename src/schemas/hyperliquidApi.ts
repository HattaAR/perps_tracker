import { z } from 'zod';

/**
 * Loose, defensive Zod schemas (`.passthrough()`) for Hyperliquid REST API responses.
 * Always parsed via `.safeParse()` so newly introduced fields (e.g. `evmEscrows`),
 * nullable numeric fields, or numeric-vs-string variations never crash wallet loads.
 */

const isDevEnv = (): boolean => {
  try {
    return Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
  } catch {
    return false;
  }
};

/**
 * Tolerant numeric-string parser accepting `string | number | null | undefined`
 * and safely normalizing to a string (default `'0'`).
 */
export const TolerantNumericStringSchema = z
  .union([z.string(), z.number()])
  .nullish()
  .default('0')
  .transform((val) => {
    if (val === null || val === undefined || val === '') return '0';
    return String(val);
  });

/**
 * Tolerant optional numeric-string parser preserving `null` as `null` and
 * `undefined`/empty string as `undefined` (used for nullable prices like `entryPx` and `liquidationPx`).
 */
export const OptionalTolerantNumericStringSchema = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((val): string | null | undefined => {
    if (val === null) return null;
    if (val === undefined || val === '') return undefined;
    return String(val);
  });

/**
 * Tolerant optional integer parser accepting `number | string | null | undefined`.
 */
export const OptionalTolerantTokenIndexSchema = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((val) => {
    if (val === null || val === undefined || val === '') return undefined;
    const n = typeof val === 'number' ? val : Number(val);
    return Number.isFinite(n) ? Math.trunc(n) : undefined;
  });

/**
 * Tolerant finite-number parser accepting `number | string` (coercing numeric strings safely).
 */
export const TolerantNumberSchema = z
  .union([z.number(), z.string()])
  .transform((val, ctx) => {
    const n = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(n)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Expected finite number' });
      return z.NEVER;
    }
    return n;
  });

export const MarginSummarySchema = z
  .object({
    accountValue: TolerantNumericStringSchema,
    totalNtlPos: TolerantNumericStringSchema,
    totalRawUsd: TolerantNumericStringSchema,
    totalMarginUsed: TolerantNumericStringSchema,
  })
  .passthrough();

export const PositionLeverageSchema = z
  .object({
    type: z.string().nullish().default('cross').transform((v) => v ?? 'cross'),
    value: TolerantNumberSchema,
    rawUsd: OptionalTolerantNumericStringSchema,
  })
  .passthrough();

export const CumFundingSchema = z
  .object({
    allTime: TolerantNumericStringSchema,
    sinceOpen: TolerantNumericStringSchema,
    sinceChange: TolerantNumericStringSchema,
  })
  .passthrough();

export const RawPerpPositionSchema = z
  .object({
    coin: z.string(),
    szi: TolerantNumericStringSchema,
    leverage: PositionLeverageSchema,
    entryPx: OptionalTolerantNumericStringSchema,
    positionValue: TolerantNumericStringSchema,
    unrealizedPnl: TolerantNumericStringSchema,
    returnOnEquity: OptionalTolerantNumericStringSchema,
    liquidationPx: OptionalTolerantNumericStringSchema,
    marginUsed: TolerantNumericStringSchema,
    maxLeverage: z.union([z.number(), z.string()]).nullish().transform((v) => {
      if (v === null || v === undefined || v === '') return undefined;
      const n = typeof v === 'number' ? v : Number(v);
      return Number.isFinite(n) ? n : undefined;
    }),
    cumFunding: CumFundingSchema.nullish(),
  })
  .passthrough();

export const AssetPositionWrapperSchema = z
  .object({
    type: z.string().nullish().default('oneWay').transform((v) => v ?? 'oneWay'),
    position: RawPerpPositionSchema,
  })
  .passthrough();

export const ClearinghouseStateSchema = z
  .object({
    marginSummary: MarginSummarySchema,
    crossMarginSummary: MarginSummarySchema.nullish(),
    crossMaintenanceMarginUsed: OptionalTolerantNumericStringSchema,
    withdrawable: OptionalTolerantNumericStringSchema,
    assetPositions: z
      .array(z.unknown())
      .nullish()
      .default([])
      .transform((items) => {
        if (!items) return [] as Array<z.output<typeof AssetPositionWrapperSchema>>;
        const valid: Array<z.output<typeof AssetPositionWrapperSchema>> = [];
        for (const item of items) {
          const parsed = AssetPositionWrapperSchema.safeParse(item);
          if (parsed.success) {
            valid.push(parsed.data);
          } else if (isDevEnv()) {
            console.warn('[HyperliquidSchema] Skipping unexpected clearinghouseState position item:', parsed.error.issues);
          }
        }
        return valid;
      }),
    time: z.number().nullish(),
  })
  .passthrough();

export const SpotBalanceRawSchema = z
  .object({
    coin: z.string().min(1),
    token: OptionalTolerantTokenIndexSchema,
    total: TolerantNumericStringSchema,
    hold: TolerantNumericStringSchema,
    entryNtl: TolerantNumericStringSchema,
  })
  .passthrough();

export const SpotClearinghouseStateSchema = z
  .object({
    balances: z
      .array(z.unknown())
      .nullish()
      .default([])
      .transform((items) => {
        if (!items) return [] as Array<z.output<typeof SpotBalanceRawSchema>>;
        const valid: Array<z.output<typeof SpotBalanceRawSchema>> = [];
        for (const item of items) {
          const parsed = SpotBalanceRawSchema.safeParse(item);
          if (parsed.success) {
            valid.push(parsed.data);
          } else if (isDevEnv()) {
            console.warn(
              '[HyperliquidSchema] Skipping unexpected spotClearinghouseState balance item:',
              parsed.error.issues,
            );
          }
        }
        return valid;
      }),
    tokenToAvailableAfterMaintenance: z.unknown().nullish(),
    evmEscrows: z.unknown().nullish(),
  })
  .passthrough();

export const AllMidsSchema = z.record(z.string(), z.string());

export const SpotTokenSchema = z
  .object({
    name: z.string(),
    szDecimals: z.number(),
    weiDecimals: z.number(),
    index: z.number().int(),
    tokenId: z.string().optional(),
    isCanonical: z.boolean().optional(),
    evmContract: z.unknown().optional(),
    fullName: z.string().nullable().optional(),
  })
  .passthrough();

export const SpotUniverseEntrySchema = z
  .object({
    tokens: z.tuple([z.number().int(), z.number().int()]),
    name: z.string(),
    index: z.number().int(),
    isCanonical: z.boolean().optional(),
  })
  .passthrough();

export const SpotMetaSchema = z
  .object({
    tokens: z.array(SpotTokenSchema),
    universe: z.array(SpotUniverseEntrySchema),
  })
  .passthrough();

export const SpotAssetCtxSchema = z
  .object({
    coin: z.string().optional(),
    prevDayPx: z.string().optional(),
    dayNtlVlm: z.string().optional(),
    markPx: z.string().optional(),
    midPx: z.string().nullable().optional(),
    circulatingSupply: z.string().optional(),
    totalSupply: z.string().optional(),
    dayBaseVlm: z.string().optional(),
  })
  .passthrough();

export const SpotMetaAndAssetCtxsSchema = z.tuple([
  SpotMetaSchema,
  z.array(SpotAssetCtxSchema),
]);

export const PerpUniverseEntrySchema = z
  .object({
    name: z.string(),
    szDecimals: z.number(),
    maxLeverage: z.number().optional(),
    onlyIsolated: z.boolean().optional(),
    isDelisted: z.boolean().optional(),
    marginMode: z.string().optional(),
  })
  .passthrough();

export const PerpMetaSchema = z
  .object({
    universe: z.array(PerpUniverseEntrySchema),
    marginTables: z.array(z.unknown()).optional(),
    collateralToken: z.number().optional(),
  })
  .passthrough();

export const PerpAssetCtxSchema = z
  .object({
    funding: z.string().optional(),
    openInterest: z.string().optional(),
    prevDayPx: z.string().optional(),
    dayNtlVlm: z.string().optional(),
    premium: z.string().nullable().optional(),
    oraclePx: z.string().optional(),
    markPx: z.string().optional(),
    midPx: z.string().nullable().optional(),
    impactPxs: z.array(z.string()).nullable().optional(),
    dayBaseVlm: z.string().optional(),
  })
  .passthrough();

export const MetaAndAssetCtxsSchema = z.tuple([
  PerpMetaSchema,
  z.array(PerpAssetCtxSchema),
]);

export const PerpDexSchema = z
  .object({
    name: z.string(),
    fullName: z.string().optional(),
    deployer: z.string().optional(),
  })
  .passthrough();

export const PerpDexsSchema = z.array(PerpDexSchema.nullable());

export const USER_ABSTRACTION_MODES = [
  'default',
  'disabled',
  'unifiedAccount',
  'portfolioMargin',
  'dexAbstraction',
] as const;

export const UserAbstractionSchema = z.enum(USER_ABSTRACTION_MODES);

export const BorrowLendAmountSchema = z
  .object({
    basis: z.string(),
    value: z.string(),
  })
  .passthrough();

export const BorrowLendTokenStateSchema = z
  .object({
    borrow: BorrowLendAmountSchema,
    supply: BorrowLendAmountSchema,
  })
  .passthrough();

export const BorrowLendUserStateObjectSchema = z
  .object({
    tokenToState: z.array(z.tuple([z.number().int(), BorrowLendTokenStateSchema])).default([]),
    health: z.string().nullable().optional(),
    healthFactor: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .passthrough();

export const BorrowLendUserStateSchema = BorrowLendUserStateObjectSchema.nullable();

export const PortfolioPointSchema = z.tuple([z.number(), z.string()]);

export const PortfolioWindowSchema = z
  .object({
    accountValueHistory: z.array(PortfolioPointSchema),
    pnlHistory: z.array(PortfolioPointSchema),
    vlm: z.string(),
  })
  .passthrough();

export const PortfolioSchema = z.array(z.tuple([z.string(), PortfolioWindowSchema]));

export const OpenOrderSchema = z
  .object({
    coin: z.string(),
    side: z.string(),
    limitPx: TolerantNumericStringSchema,
    sz: TolerantNumericStringSchema,
    oid: TolerantNumberSchema,
    timestamp: TolerantNumberSchema,
    origSz: OptionalTolerantNumericStringSchema,
    cloid: z.string().nullish(),
    orderType: z.string().nullish(),
    reduceOnly: z.boolean().nullish(),
    isTrigger: z.boolean().nullish(),
    triggerPx: OptionalTolerantNumericStringSchema,
    triggerCondition: z.string().nullish(),
    isPositionTpsl: z.boolean().nullish(),
    tif: z.string().nullish(),
    children: z.array(z.unknown()).nullish(),
  })
  .passthrough();

export const OpenOrdersSchema = z
  .array(z.unknown())
  .nullish()
  .default([])
  .transform((items) => {
    if (!items) return [] as Array<z.output<typeof OpenOrderSchema>>;
    const valid: Array<z.output<typeof OpenOrderSchema>> = [];
    for (const item of items) {
      const parsed = OpenOrderSchema.safeParse(item);
      if (parsed.success) valid.push(parsed.data);
      else if (isDevEnv()) {
        console.warn('[HyperliquidSchema] Skipping unexpected openOrder item:', parsed.error.issues);
      }
    }
    return valid;
  });

export const SubAccountSchema = z
  .object({
    name: z.string(),
    subAccountUser: z.string(),
    master: z.string(),
    clearinghouseState: ClearinghouseStateSchema,
    spotState: SpotClearinghouseStateSchema,
  })
  .passthrough();

export const SubAccountsSchema = z.array(SubAccountSchema).nullable();

export const VaultEquitySchema = z
  .object({
    vaultAddress: z.string(),
    equity: TolerantNumericStringSchema,
    lockedUntilTimestamp: z.number().nullish(),
  })
  .passthrough();

export const UserVaultEquitiesSchema = z
  .array(VaultEquitySchema)
  .nullish()
  .default([])
  .transform((v) => v ?? []);

export const RawFillSchema = z
  .object({
    coin: z.string(),
    px: TolerantNumericStringSchema,
    sz: TolerantNumericStringSchema,
    side: z.string(),
    time: TolerantNumberSchema,
    startPosition: TolerantNumericStringSchema,
    dir: z.string().nullish().default('').transform((v) => v ?? ''),
    closedPnl: TolerantNumericStringSchema,
    hash: z.string().nullish().default('').transform((v) => v ?? ''),
    oid: TolerantNumberSchema,
    crossed: z.boolean().nullish().default(false).transform((v) => Boolean(v)),
    fee: TolerantNumericStringSchema,
    tid: TolerantNumberSchema,
    feeToken: z.string().nullish().transform((v) => v ?? undefined),
    cloid: z.string().nullish(),
    twapId: z.number().nullish(),
    builderFee: OptionalTolerantNumericStringSchema,
  })
  .passthrough();

export const UserFillsSchema = z.array(RawFillSchema);

export const LedgerDeltaSchema = z
  .object({
    type: z.string(),
  })
  .passthrough();

export const RawLedgerUpdateSchema = z
  .object({
    time: TolerantNumberSchema,
    hash: z.string().nullish().default('').transform((v) => v ?? ''),
    delta: LedgerDeltaSchema,
  })
  .passthrough();

export const UserNonFundingLedgerUpdatesSchema = z
  .array(z.unknown())
  .nullish()
  .default([])
  .transform((items) => {
    if (!items) return [] as Array<z.output<typeof RawLedgerUpdateSchema>>;
    const valid: Array<z.output<typeof RawLedgerUpdateSchema>> = [];
    for (const item of items) {
      const parsed = RawLedgerUpdateSchema.safeParse(item);
      if (parsed.success) valid.push(parsed.data);
      else if (isDevEnv()) {
        console.warn('[HyperliquidSchema] Skipping unexpected ledger update item:', parsed.error.issues);
      }
    }
    return valid;
  });

export type MarginSummary = z.output<typeof MarginSummarySchema>;
export type RawPerpPosition = z.output<typeof RawPerpPositionSchema>;
export type AssetPositionWrapper = z.output<typeof AssetPositionWrapperSchema>;
export type ClearinghouseState = z.output<typeof ClearinghouseStateSchema>;
export interface SpotBalanceRaw {
  coin: string;
  token?: number;
  total: string;
  hold: string;
  entryNtl?: string | null;
  [k: string]: unknown;
}
export interface SpotClearinghouseState {
  balances: SpotBalanceRaw[];
  tokenToAvailableAfterMaintenance?: unknown;
  evmEscrows?: unknown;
  [k: string]: unknown;
}
export type AllMids = z.infer<typeof AllMidsSchema>;
export type SpotToken = z.infer<typeof SpotTokenSchema>;
export type SpotUniverseEntry = z.infer<typeof SpotUniverseEntrySchema>;
export type SpotMeta = z.infer<typeof SpotMetaSchema>;
export type SpotAssetCtx = z.infer<typeof SpotAssetCtxSchema>;
export type SpotMetaAndAssetCtxs = z.infer<typeof SpotMetaAndAssetCtxsSchema>;
export type PerpUniverseEntry = z.infer<typeof PerpUniverseEntrySchema>;
export type PerpMeta = z.infer<typeof PerpMetaSchema>;
export type PerpAssetCtx = z.infer<typeof PerpAssetCtxSchema>;
export type MetaAndAssetCtxs = z.infer<typeof MetaAndAssetCtxsSchema>;
export type PerpDex = z.infer<typeof PerpDexSchema>;
export type PerpDexs = z.infer<typeof PerpDexsSchema>;
export type UserAbstractionMode = z.infer<typeof UserAbstractionSchema>;
export type BorrowLendTokenState = z.infer<typeof BorrowLendTokenStateSchema>;
export type BorrowLendUserState = z.infer<typeof BorrowLendUserStateSchema>;
export type PortfolioPoint = z.infer<typeof PortfolioPointSchema>;
export type PortfolioWindow = z.infer<typeof PortfolioWindowSchema>;
export type Portfolio = z.infer<typeof PortfolioSchema>;
export type OpenOrder = z.infer<typeof OpenOrderSchema>;
export type SubAccount = z.infer<typeof SubAccountSchema>;
export type SubAccounts = z.infer<typeof SubAccountsSchema>;
export type VaultEquity = z.infer<typeof VaultEquitySchema>;
export type RawFill = z.infer<typeof RawFillSchema>;
export type LedgerDelta = z.infer<typeof LedgerDeltaSchema>;
export type RawLedgerUpdate = z.infer<typeof RawLedgerUpdateSchema>;
