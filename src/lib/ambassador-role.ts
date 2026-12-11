export function isAmbassadorOperator(id: string | undefined) {
  return !!id && (process.env.AMBASSADOR_ADMIN_ACCOUNT_IDS ?? "").split(",").some((x) => x.trim() === id);
}
