-- Migration: Auto-create agent record on user signup
-- Description: Creates a trigger that automatically inserts an agent record
--              when a new user signs up via Supabase Auth

-- Function to handle new user signup
-- Uses SECURITY DEFINER to access auth schema from public schema trigger
CREATE OR REPLACE FUNCTION public.handle_new_user_signup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    user_name TEXT;
    user_email TEXT;
BEGIN
    -- Get email from the new user record
    user_email := NEW.email;

    -- Extract name from user metadata or derive from email
    -- Priority: raw_user_meta_data.full_name > raw_user_meta_data.name > email prefix
    user_name := COALESCE(
        NEW.raw_user_meta_data->>'full_name',
        NEW.raw_user_meta_data->>'name',
        SPLIT_PART(user_email, '@', 1)
    );

    -- Create agent record for the new user
    -- agency_id is NULL initially (user can join an agency later)
    INSERT INTO public.agents (
        user_id,
        email,
        name,
        is_active,
        settings,
        created_at,
        updated_at
    ) VALUES (
        NEW.id,
        user_email,
        user_name,
        true,
        '{}'::jsonb,
        NOW(),
        NOW()
    );

    RETURN NEW;
EXCEPTION
    WHEN unique_violation THEN
        -- Agent already exists for this user, skip creation
        RAISE NOTICE 'Agent already exists for user %', NEW.id;
        RETURN NEW;
    WHEN OTHERS THEN
        -- Log error but don't block user creation
        RAISE WARNING 'Failed to create agent for user %: %', NEW.id, SQLERRM;
        RETURN NEW;
END;
$$;

-- Create trigger on auth.users table
-- Fires AFTER INSERT to ensure the user record is fully committed
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user_signup();

-- Add comment for documentation
COMMENT ON FUNCTION public.handle_new_user_signup() IS
    'Automatically creates an agent record when a new user signs up. '
    'Extracts name from user metadata or email prefix. '
    'Uses SECURITY DEFINER to access auth schema.';
