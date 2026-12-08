-- সুমন VA — মালিকের চালানোর SQL (২০২৬-১২-০৮)
-- ============================================================================
-- এই ফাইলের SQL শুধু আপনিই চালাবেন (Supabase ড্যাশবোর্ডের SQL Editor থেকে)।
-- Muse এটা চালায়নি, চালাবেও না।
--
-- কীসের জন্য: মেমোরির ভেক্টর-খোঁজ (pgvector) — প্রতি-মানুষের তথ্য আর
-- শেখা উদাহরণ দ্রুত খুঁজে বের করার জন্য। এটা না চালালেও অ্যাপ চলবে —
-- তখন ভেতরের হালকা পদ্ধতিতে (TF-IDF) খোঁজা হবে। এটা চালালে খোঁজা আরও
-- ভালো হবে। কোনো পুরনো তথ্য মুছবে না, কোনো টেবিল বদলাবে না।
--
-- চালানোর আগে: নিচের ৩টা অংশ একসাথে চালান (কপি করে SQL Editor-এ বসিয়ে Run)।
-- ============================================================================

-- ১) pgvector এক্সটেনশন চালু করা (ভেক্টর সংরক্ষণের জন্য)
CREATE EXTENSION IF NOT EXISTS vector;

-- ২) মেমোরি ভেক্টরের টেবিল (তথ্য + তার ভেক্টর)
CREATE TABLE IF NOT EXISTS va_memory_vectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid,
  fact_id text,
  text text NOT NULL,
  embedding vector(384) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ৩) টেবিলের নিরাপত্তা (RLS চালু — যাতে Supabase-এর পাবলিক API দিয়ে বাইরে থেকে কেউ পড়তে না পারে)
ALTER TABLE public.va_memory_vectors ENABLE ROW LEVEL SECURITY;

-- ৪) দ্রুত খোঁজার ইনডেক্স (HNSW — খালি টেবিলেও শুরু থেকে নির্ভুল কাজ করে)
CREATE INDEX IF NOT EXISTS va_memory_vectors_embedding_idx
  ON va_memory_vectors USING hnsw (embedding vector_cosine_ops);

-- ============================================================================
-- মন্তব্য: embedding-এর মাত্রা ৩৮৪ ধরা হয়েছে (all-MiniLM-L6-v2 ধরনের মডেল)।
-- ভবিষ্যতে অন্য মডেল ব্যবহার করলে vector(384)-এর সংখ্যাটা সেই মডেলের
-- মাত্রায় বদলে নিতে হবে — চালানোর আগে জানাবেন।
-- ============================================================================
