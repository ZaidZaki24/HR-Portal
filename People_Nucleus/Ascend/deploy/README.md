# Deploying Ascend to OpenShift (project `people-org`)

https://ascend-people-org.apps.ocpv2.jazz.com.pk

## First time

```sh
oc login --token=… --server=https://api.ocpv2.jazz.com.pk:6443
oc project people-org
oc apply -f deploy/openshift.yaml        # image stream, build, volume, app, service, route
sh deploy/create-secret.sh               # API keys + Microsoft directory credentials from .env.local
```

Then build and ship (below).

## Build and ship a new version

The image is built inside OpenShift from an upload of this folder. Upload a
clean copy, so `.env.local`, people data and `node_modules` never leave the
machine:

```sh
rm -rf /tmp/ascend-upload && mkdir /tmp/ascend-upload
rsync -a --exclude-from=.dockerignore ./ /tmp/ascend-upload/
oc start-build ascend --from-dir=/tmp/ascend-upload --follow
```

A finished build rolls the app out by itself.

## Udemy Business

Plans search the organisation's licensed Udemy Business library first. Add the
four values to the `ascend` Secret (the secret is read silently, so it stays
out of shell history), then restart so the pod picks them up:

```sh
read -s UDEMY_SECRET   # paste the Client Secret, press Enter
oc set data secret/ascend \
  --from-literal=UDEMY_SUBDOMAIN=jazz \
  --from-literal=UDEMY_ACCOUNT_ID=<account id> \
  --from-literal=UDEMY_CLIENT_ID=<client id> \
  --from-literal=UDEMY_CLIENT_SECRET="$UDEMY_SECRET"
unset UDEMY_SECRET
oc rollout restart deployment/ascend
```

Udemy's API cannot search, so Ascend keeps a copy of the English part of the
catalogue (about 300 pages, several minutes to pull) and refreshes it once a
day. Signed in as an administrator, open `/api/admin/udemy`: the first visit
starts the pull, and refreshing shows `sync.pagesDone` / `pagesTotal`. When
`courses` is non-zero, `/api/admin/udemy?q=leadership` shows what a plan for
that skill would get. Until then, plans use web search as before.

## Data

Everything the app writes lives on the `ascend-data` volume (mounted at
`/app/storage`): `data/` and the extracted SCORM courses. On an empty volume
the catalogue shipped in the image (competencies, roles, question bank,
Tempo titles) is laid down once; after that the volume is the source of truth
and redeploys never overwrite it.

People come from **Admin → People → Sync from Microsoft Teams**.

## Postgres (Ascend v2.0 and the Skills Intelligence Layer)

Ascend's records and the skills layer live in Postgres on the same project:

    sh deploy/create-db-secret.sh     # once — generates the password into the `ascend-db` Secret
    oc apply -f deploy/postgres.yaml  # server, volume, nightly backup CronJob
    sh deploy/build.sh                # app picks up ascend-db and creates its tables on first start

On first start the app imports the JSON files already on the `ascend-data`
volume (people, learner records, library, Tempo) into `ascend_store`, and
seeds `skills_layer` with the four tenants, the skill list, the AI Engineer
and AI Associate roles, and Ascend's existing competencies and roles under
the same ids.

Restore drill (layer SP-08): backups are `pg_dump -Fc` files on the
`ascend-postgres-backup` volume, fourteen days kept. To restore one:

    oc debug job/ascend-postgres-backup -- sh -c 'ls -lt /backup | head'
    oc exec deploy/ascend-postgres -- pg_restore --clean -d skills_layer < skills_layer-YYYYMMDD-HHMM.dump

External systems call the layer API at `/api/skills/v1` with a key from
`SKILLS_API_KEYS` ("moxiv:<key>,ats:<key>") in the `ascend` Secret.

## Real data from Nucleus

Ascend reads its real data straight from the Nucleus database
(`people_nucleus`), with **Nucleus's own login** (secret `nucleus-hrpg`, the
same one `nucleus-api` uses), through PgBouncer. Every query is read-only.
Nothing is created on the database server; no extra logins or passwords.

| Ascend | Nucleus table |
|---|---|
| People: current employees (ex-employees left out) | `hrsrc_ihrms__dbo__empbase` (HR EmpBase copy) |
| People: candidates hired in Nucleus | `mv_moxivcandidates` + `mv_jobs` |
| Skills + P1–P7 level descriptions | `skills_taxonomy_skill` |
| Job roles | `skills_taxonomy_role` |
| Skills each role needs, level 1–7 | `skills_taxonomy_role_skill` |

Each person's job role is matched from their HR job title + grade (+ division)
to a taxonomy role. Joins: `src/lib/server/nucleus-db.ts`.

**Switching it on** is done by the deploy workflow (`ascend-deploy.yml`, step
"Connect Ascend to the Nucleus database"): it sets `NUCLEUS_LINK=true`,
`NUCLEUS_DB_HOSTS` and `NUCLEUS_DB_USER/PASSWORD/NAME` (references to
`nucleus-hrpg`) on the Deployment. Ascend's own records (assessments, plans,
progress) stay in its own Postgres.

On the first sync after linking, Ascend's earlier demo skills and roles are
retired and people Nucleus doesn't list (old Microsoft Teams sync entries,
the local "Platform Administrator") are deactivated — nothing is deleted.
To go back: `oc set env deployment/ascend NUCLEUS_LINK=false`.

While linked, skills and roles are read-only in Ascend (change them in the
Nucleus taxonomy); people who leave Jazz are deactivated, never deleted.
