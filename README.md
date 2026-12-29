# Pathology Lab & Diagnostic Portal

Static HTML/CSS/Vanilla JS frontend for GitHub Pages with Supabase Auth, Postgres, and private PDF Storage. No build step or paid service is required.

## Setup

1. Create a Supabase project on the free tier. Open **SQL Editor**, paste all of `schema.sql`, and run it.
2. In `js/config.js`, replace `YOUR_SUPABASE_URL` and `YOUR_SUPABASE_ANON_KEY` with the project URL and public anon key from **Project Settings → API**. Update the `LAB_INFO` values for your lab.
3. Create your first user using the account page. Confirm the email if confirmation is enabled. Then run this in the Supabase SQL Editor, replacing the email:

   ```sql
   update public.profiles
   set role = 'admin'
   where id = (select id from auth.users where email = 'admin@example.com');
   ```

4. In Supabase **Authentication → URL Configuration**, set the site URL to your GitHub Pages URL and add that URL to the allowed redirect URLs.
5. Push this folder to a GitHub repository. In **Settings → Pages**, choose deployment from the `main` branch and `/ (root)`. Open the published site URL.

The reports bucket is private and accepts PDF files up to 10 MB. Admins upload reports from `admin.html`; customers can access published files from `dashboard.html`. Keep the anon key public-facing only—never put a Supabase service-role key in the site.
