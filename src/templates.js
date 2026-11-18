// Project templates: predefined RAID items preloaded when creating a project.
// Each template item has a type, bilingual title (title_es / title_en) and
// optional fields. The server picks the title by the requested language.
const TEMPLATES = {
  cloud_migration: [
    { type: 'risk', title_es: 'Falta de inventario de dependencias entre sistemas', probability: 'medium', impact: 'high', mitigation: 'Ejecutar inventario completo de dependencias y probar el plan de rollback antes del cutover.' },
    { type: 'risk', title_es: 'Fin de soporte del sistema legacy antes de la migración', title_en: 'Legacy system end-of-support before migration completes', probability: 'medium', impact: 'medium', mitigation: 'Negotiate extended support window; keep legacy system in read-only mode.' },
    { type: 'risk', title_es: 'Incumplimiento de regulaciones de datos (residencia/compliance)', title_en: 'Data residency / compliance breach', probability: 'low', impact: 'high', mitigation: 'Review data residency and compliance requirements with legal.' },
    { type: 'assumption', title_es: 'El proveedor cloud garantiza 99.9% de disponibilidad', title_en: 'Cloud provider guarantees 99.9% uptime SLA', validation_plan: 'Confirm with the vendor and document the SLA.' },
    { type: 'assumption', title_es: 'La red corporativa permite conectividad al cloud', title_en: 'Corporate network allows cloud connectivity', validation_plan: 'Verify with network team; request firewall rules early.' },
    { type: 'issue', title_es: 'Ambiente de pruebas no disponible', title_en: 'Test environment not provisioned yet', severity: 'high' },
    { type: 'dependency', title_es: 'Aprobación del equipo de seguridad del cliente', title_en: 'Client security team approval', depends_on: 'Client security team' },
    { type: 'dependency', title_es: 'Onboarding del proveedor cloud completado', title_en: 'Cloud provider onboarding completed', depends_on: 'Cloud provider onboarding' },
  ],
  erp_implementation: [
    { type: 'risk', title_es: 'Resistencia al cambio de los usuarios clave', title_en: 'Key users resist the new ERP processes', probability: 'medium', impact: 'high', mitigation: 'Freeze customizations during hypercare; train super users first.' },
    { type: 'risk', title_es: 'Calidad de datos insuficiente para la migración', title_en: 'Poor data quality blocks migration', probability: 'medium', impact: 'high', mitigation: 'Run data cleansing sprints before the first migration rehearsal.' },
    { type: 'assumption', title_es: 'Los procesos actuales se mapean al estándar del ERP', title_en: 'Current processes map to ERP standard', validation_plan: 'Confirm with process owners; document exceptions.' },
    { type: 'issue', title_es: 'Integraciones legales sin especificación', title_en: 'Legacy integrations not documented', severity: 'medium' },
    { type: 'dependency', title_es: 'Dueños de proceso del cliente disponibles', title_en: 'Client process owners available', depends_on: 'Client process owners' },
  ],
  product_launch: [
    { type: 'risk', title_es: 'Baja adopción en las primeras semanas', title_en: 'Low adoption in the first weeks', probability: 'medium', impact: 'high', mitigation: 'Define launch criteria and a rollback plan before go-live.' },
    { type: 'risk', title_es: 'Sobrecarga del equipo de soporte', title_en: 'Support team overwhelmed at launch', probability: 'medium', impact: 'medium', mitigation: 'Prepare support scripts and FAQ; brief the support team.' },
    { type: 'assumption', title_es: 'El mercado objetivo responde al precio definido', title_en: 'Target market accepts the pricing', validation_plan: 'Validate with a pilot group before scaling.' },
    { type: 'issue', title_es: 'Métricas de producto sin dashboard', title_en: 'Product metrics lack a dashboard', severity: 'medium' },
    { type: 'dependency', title_es: 'Aprobación de marketing para el lanzamiento', title_en: 'Marketing sign-off for launch', depends_on: 'Marketing sign-off' },
  ],
};

module.exports = { TEMPLATES };
