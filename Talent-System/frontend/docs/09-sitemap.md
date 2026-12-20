# MOXIV Enterprise — Complete Sitemap (routes)

```
/                                   Landing (marketing)
(auth)
  /login  /signup  /forgot-password  /reset-password
  /otp  /2fa  /sso  /org-login  /invite/[token]

(onboarding)
  /onboarding                       Wizard (steps: welcome→profile→brand→departments→roles→permissions→invite→review)

(app)
  /dashboard

  /jobs                             ?view=list|kanban|calendar  ?status=  ?dept=
  /jobs/new                         Create-job stepper
  /jobs/[id]                        Overview (detail shell)
  /jobs/[id]/candidates
  /jobs/[id]/competencies           Competency Builder
  /jobs/[id]/jd                     JD Builder
  /jobs/[id]/rubrics                Rubric Editor
  /jobs/[id]/questions              Question Strategy
  /jobs/[id]/interview              Interview & Avatar settings
  /jobs/[id]/pipeline               Pipeline configuration (DnD)
  /jobs/[id]/offer                  Offer templates
  /jobs/[id]/documents
  /jobs/[id]/analytics

  /candidates                       Directory  ?job=  ?stage=  ?tag=
  /candidates/[id]                  Profile Overview (detail shell)
  /candidates/[id]/timeline
  /candidates/[id]/evaluation
  /candidates/[id]/interviews
  /candidates/[id]/communication    (email / whatsapp / sms tabs)
  /candidates/[id]/documents
  /candidates/[id]/activity

  /crm                              CRM pipeline board / comms hub

  /interviews                       Sessions list  ?status=live|scheduled|completed
  /interviews/schedule
  /interviews/[id]                  Session summary
  /interviews/[id]/monitor          Recruiter live monitoring
  /interviews/[id]/transcript

  /evaluation                       Evaluations list
  /evaluation/[id]                  Candidate report
  /evaluation/compare               Comparison (?ids=a,b,c)

  /integrity                        Fraud dashboard
  /integrity/[sessionId]            Final integrity report (tabs: identity/timeline/events/behavior/environment/device)

  /automation                       Automations list
  /automation/new                   Workflow builder
  /automation/[id]                  Edit workflow / run history

  /analytics                        Executive analytics
  /analytics/funnel
  /analytics/recruiters
  /analytics/departments
  /analytics/quality-of-hire
  /analytics/bias
  /analytics/sources
  /analytics/drop-off
  /analytics/time-to-hire
  /analytics/offer-rate
  /analytics/workforce              Workforce Intelligence (heatmap/succession/mobility/matrix/graph)

  /copilot                          AI Recruiter Copilot

  /organization                     Overview
  /organization/users
  /organization/roles
  /organization/permissions
  /organization/departments
  /organization/audit
  /organization/domains
  /organization/branding            White-label / Theme Builder
  /organization/integrations
  /organization/integrations/webhooks
  /organization/integrations/api-keys

  /settings                         General
  /settings/security
  /settings/privacy
  /settings/languages
  /settings/interview-policies
  /settings/retention
  /settings/notifications
  /settings/billing
  /settings/subscription

  /profile                          User profile & preferences

  /help                             Knowledge base
  /help/docs
  /help/tutorials
  /help/tickets
  /help/tickets/[id]
  /help/contact

(interview)  — candidate-facing, tokenized
  /session/[token]                  Waiting room
  /session/[token]/device
  /session/[token]/identity
  /session/[token]/instructions
  /session/[token]/live
  /session/[token]/complete
```

Route groups map to shells: `(auth)`, `(onboarding)`, `(app)`, `(interview)`.
```
