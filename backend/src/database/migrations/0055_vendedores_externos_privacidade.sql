-- Permite solicitações de privacidade para representantes externos sem alterar migrations aplicadas.
ALTER TABLE public.lgpd_requests DROP CONSTRAINT lgpd_requests_subject_type_check;
ALTER TABLE public.lgpd_requests ADD CONSTRAINT lgpd_requests_subject_type_check
  CHECK (subject_type IN ('CLIENT', 'USER', 'PREPOSTO'));

-- Financeiro pode manter o cadastro, mas a exclusão continua com Admin/Gestão.
INSERT INTO public.tenant_role_permissions (tenant_id, role_id, permission_slug)
SELECT tr.tenant_id, tr.id, p.slug
FROM public.tenant_roles tr
CROSS JOIN public.permissions p
WHERE tr.deleted_at IS NULL
  AND LOWER(tr.name) = 'financeiro'
  AND p.slug IN ('prepostos.criar', 'prepostos.editar')
ON CONFLICT (tenant_id, role_id, permission_slug) DO NOTHING;
