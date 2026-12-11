const PROJECT_TEMPLATES = {
  software_sprint: {
    key: 'software_sprint',
    name: 'Software Sprint',
    description: 'Two-week engineering sprint workflow with triage, development, QA, and release.',
    color: '#8B7CF6',
    tasks: [
      {
        title: 'Define sprint goals & API contracts',
        description: 'Finalize endpoint schemas and acceptance criteria with engineering.',
        status: 'done',
        priority: 'high',
        labels: ['planning', 'architecture'],
        subtasks: [
          { title: 'Review RFC doc', completed: true },
          { title: 'Sign off API payloads', completed: true },
        ],
      },
      {
        title: 'Implement core backend endpoints',
        description: 'Build validated REST handlers and unit tests.',
        status: 'in_progress',
        priority: 'urgent',
        labels: ['backend'],
        subtasks: [
          { title: 'Add schema validation', completed: true },
          { title: 'Write integration suite', completed: false },
        ],
      },
      {
        title: 'Responsive UI polish & accessibility check',
        description: 'Verify keyboard navigation, focus rings, and mobile breakpoints.',
        status: 'todo',
        priority: 'medium',
        labels: ['frontend', 'a11y'],
        subtasks: [
          { title: 'Audit contrast ratios', completed: false },
          { title: 'Test mobile drawer', completed: false },
        ],
      },
      {
        title: 'Production monitoring & release checklist',
        description: 'Prepare error alerts and rollback plan before deploy.',
        status: 'backlog',
        priority: 'low',
        labels: ['devops'],
      },
    ],
  },
  product_launch: {
    key: 'product_launch',
    name: 'Product Launch',
    description: 'Cross-functional launch tracker covering product readiness, docs, and GTM.',
    color: '#14B8A6',
    tasks: [
      {
        title: 'Finalize launch messaging & positioning',
        description: 'Align product headlines, feature highlights, and changelog.',
        status: 'in_progress',
        priority: 'high',
        labels: ['gtm', 'copy'],
        subtasks: [
          { title: 'Draft announcement post', completed: true },
          { title: 'Approve hero visuals', completed: false },
        ],
      },
      {
        title: 'Publish customer help center guides',
        description: 'Document onboarding steps and FAQ.',
        status: 'todo',
        priority: 'medium',
        labels: ['docs'],
      },
      {
        title: 'Beta customer feedback synthesis',
        description: 'Consolidate early adopter notes and prioritize fixes.',
        status: 'backlog',
        priority: 'medium',
        labels: ['research'],
      },
    ],
  },
  marketing_campaign: {
    key: 'marketing_campaign',
    name: 'Marketing Campaign',
    description: 'Plan campaign assets, content calendar, and performance metrics.',
    color: '#EC4899',
    tasks: [
      {
        title: 'Create campaign creative brief',
        description: 'Define target audience, channels, and conversion KPIs.',
        status: 'done',
        priority: 'high',
        labels: ['strategy'],
      },
      {
        title: 'Design social & newsletter graphics',
        description: 'Deliver responsive visual assets in brand lavender palette.',
        status: 'in_progress',
        priority: 'high',
        labels: ['design'],
      },
      {
        title: 'Schedule email sequence & analytics UTM tags',
        description: 'Configure tracking links and QA test sends.',
        status: 'todo',
        priority: 'medium',
        labels: ['email', 'analytics'],
      },
    ],
  },
  design_audit: {
    key: 'design_audit',
    name: 'Design System Audit',
    description: 'Standardize typography, spacing, tokens, and component accessibility.',
    color: '#6366F1',
    tasks: [
      {
        title: 'Audit color tokens & contrast',
        description: 'Verify WCAG AA compliance across light and dark modes.',
        status: 'in_progress',
        priority: 'high',
        labels: ['design-system', 'a11y'],
      },
      {
        title: 'Document modal & form interaction states',
        description: 'Standardize hover, focus, disabled, and loading skeleton states.',
        status: 'todo',
        priority: 'medium',
        labels: ['ui'],
      },
    ],
  },
};

module.exports = { PROJECT_TEMPLATES };
