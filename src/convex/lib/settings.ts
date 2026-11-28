import { Id } from "../_generated/dataModel";
import { MutationCtx } from "../_generated/server";

const MAX_SETTING_VALUE_LENGTH = 500;

export async function loadPlatformSetting(
  ctx: MutationCtx,
  key: string,
): Promise<{ key: string; value: string; type: string; updatedAt: number } | null> {
  const setting = await ctx.db
    .query("platformSettings")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();

  if (!setting) {
    return null;
  }

  return {
    key: setting.key,
    value: setting.value,
    type: setting.type,
    updatedAt: setting.updatedAt,
  };
}

export async function savePlatformSetting(
  ctx: MutationCtx,
  args: {
    key: string;
    value: string;
    type: string;
    updatedByUserId?: Id<"users">;
  },
): Promise<void> {
  if (args.value.length > MAX_SETTING_VALUE_LENGTH) {
    throw new Error(
      `Setting "${args.key}" exceeds the maximum value length of ${MAX_SETTING_VALUE_LENGTH} characters.`,
    );
  }

  const now = Date.now();
  const existing = await ctx.db
    .query("platformSettings")
    .withIndex("by_key", (q) => q.eq("key", args.key))
    .first();

  if (existing) {
    await ctx.db.patch(existing._id, {
      value: args.value,
      type: args.type,
      updatedByUserId: args.updatedByUserId,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("platformSettings", {
      key: args.key,
      value: args.value,
      type: args.type,
      updatedByUserId: args.updatedByUserId,
      updatedAt: now,
    });
  }
}
