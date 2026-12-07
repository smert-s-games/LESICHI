begin;

-- The owner can read directly. Other viewers use the uncached community-avatar function.
alter policy community_avatars_read on storage.objects
  using (bucket_id = 'community-avatars' and (
    ((select storage.allow_any_operation(array['object.get_authenticated', 'object.get_authenticated_info']))
      and name = (select auth.uid())::text || '/avatar.webp')
    or (name = (select auth.uid())::text || '/avatar.webp' and
      (select storage.allow_any_operation(array['object.upload','object.upload_update','object.delete','object.delete_many'])))
  ));

commit;
