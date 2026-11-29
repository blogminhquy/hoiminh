-- Phí giao dịch của Hội Mình theo gói (chủ dự án chốt ngày 28/11/2026).
-- 1. plans.fee_bps: phí giao dịch của gói, phần vạn (1000 = 10%). null thì lấy mức mặc định trong code (Miễn phí và Khởi đầu
--    10%, Chuyên nghiệp 5%, Không giới hạn 3%). Giá, trần và phí của bảng gói là dữ liệu quản trị, không đổi ở migration này.
-- 2. platform_fee_entries: sổ phí, mỗi đơn đã trả của một hội một dòng (xem packages/db/src/schema/commerce.ts).
-- Viết IF NOT EXISTS để chạy lại được: migration này được áp dụng tay lên database thật trước khi merge.
ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "fee_bps" integer;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "platform_fee_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"plan_key" text NOT NULL,
	"fee_bps" integer NOT NULL,
	"base_minor" bigint NOT NULL,
	"amount_minor" bigint NOT NULL,
	"status" text NOT NULL,
	"due_at" timestamp with time zone,
	"settlement_order_id" uuid,
	"settled_by" text,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "platform_fee_entries" ADD CONSTRAINT "platform_fee_entries_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "platform_fee_entries" ADD CONSTRAINT "platform_fee_entries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "platform_fee_entries" ADD CONSTRAINT "platform_fee_entries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "platform_fee_entries_order_uq" ON "platform_fee_entries" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_fee_entries_community_idx" ON "platform_fee_entries" USING btree ("community_id","status","created_at");--> statement-breakpoint
-- Bảng mới phải có policy như các bảng khác (0001_rls.sql chỉ chạy trên bảng lúc đó). Sổ phí là tiền của chủ hội: chỉ người
-- trong workspace của hội thấy, không mở theo danh sách hội (thành viên thường của hội cũng có trong danh sách đó).
ALTER TABLE "platform_fee_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON public.platform_fee_entries;--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.platform_fee_entries FOR ALL
  USING (hoiminh_bypass() OR hoiminh_in_list('app.workspace_ids', workspace_id))
  WITH CHECK (hoiminh_bypass() OR hoiminh_in_list('app.workspace_ids', workspace_id));--> statement-breakpoint
-- Database thật: mọi bảng thuộc vai trò hoiminh_app của API. Migration áp dụng tay chạy bằng vai trò khác,
-- nên phải trao lại quyền sở hữu bảng mới, không thì riêng bảng này bị RLS chặn.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hoiminh_app') THEN
    ALTER TABLE public.platform_fee_entries OWNER TO hoiminh_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_fee_entries TO hoiminh_app;
  END IF;
END $$;
