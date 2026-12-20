port-forward -n people-org svc/ascend-postgres 5433:5432
^Z
zsh: suspended  git ls-remote https://github.com/AI-HR-JAZZWORLD/People_Nucleus.git
zaid@NISBFIN14615-P TA-Nucleus  % clear
zaid@NISBFIN14615-P TA-Nucleus  % oc login --token=sha256~MMRFB6bM1sOPyx-DBPDWG1Zv50G6bjYGk-8d3QpLJnw --server=https://api.ocpv2.jazz.com.pk:6443

Logged into "https://api.ocpv2.jazz.com.pk:6443" as "ZAID ZAKI" using the token provided.

You have access to the following projects and can switch between them with 'oc project <projectname>':

    openshift-virtualization-os-images
  * people-org

Using project "people-org".
zaid@NISBFIN14615-P TA-Nucleus  % >....                                                                                                                                                                                      
# OpenShift from code
oc login --web --server=https://api.ocpv2.jazz.com.pk:6443
oc get pods -n people-org

# Database port open?
nc -vz 10.205.164.229 6432

# In-cluster databases
oc port-forward -n people-org svc/ascend-postgres 5433:5432

# GitHub
git ls-remote https://github.com/AI-HR-JAZZWORLD/People_Nucleus.git
zsh: no such file or directory: https://nucleus-people-org.apps.ocpv2.jazz.com.pk
zsh: no such file or directory: https://console-openshift-console.apps.ocpv2.jazz.com.pk
error: x509: “apps.ocpv2.jazz.com.pk” certificate is not standards compliant
NAME                                          READY   STATUS                   RESTARTS       AGE
ai-interview-api-21-build                     0/1     Error                    0              20d
ai-interview-api-22-build                     0/1     Error                    0              20d
ai-interview-api-23-build                     0/1     Error                    0              20d
ai-interview-api-27-build                     0/1     Completed                0              13d
ai-interview-api-30-build                     0/1     Completed                0              28h
ai-interview-api-31-build                     0/1     Completed                0              28h
ai-interview-api-32-build                     0/1     Completed                0              25h
ai-interview-api-33-build                     0/1     Completed                0              4h49m
ai-interview-api-5cff678b98-899vl             1/1     Running                  0              4h49m
ai-interview-web-17-build                     0/1     Error                    0              20d
ai-interview-web-18-build                     0/1     Error                    0              20d
ai-interview-web-19-build                     0/1     Completed                0              20d
ai-interview-web-20-build                     0/1     Completed                0              20d
ai-interview-web-21-build                     0/1     Completed                0              13d
ai-interview-web-22-build                     0/1     Completed                0              28h
ai-interview-web-23-build                     0/1     Completed                0              25h
ai-interview-web-78cbf767bc-vb8vz             1/1     Running                  0              25h
aiawards-54-build                             0/1     Error                    0              20d
aiawards-5467c67647-892j4                     1/1     Running                  0              69m
aiawards-5467c67647-sfcp2                     1/1     Running                  0              69m
aiawards-56-build                             0/1     Completed                0              20d
aiawards-db-656545bc58-rxnfl                  1/1     Running                  0              76d
aiawards-deps-1-build                         0/1     Completed                0              94d
aiawards-deps-2-build                         0/1     Completed                0              94d
aiawards-migrator-1-build                     0/1     Error                    0              94d
aiawards-migrator-2-build                     0/1     Error                    0              94d
aiawards-minio-85d55446b-fttpt                1/1     Running                  0              87d
ascend-12-build                               0/1     Completed                0              13d
ascend-13-build                               0/1     Completed                0              13d
ascend-14-build                               0/1     Completed                0              13d
ascend-15-build                               0/1     Completed                0              13d
ascend-16-build                               0/1     Completed                0              13d
ascend-6c999b4445-dphlz                       1/1     Running                  0              13d
ascend-postgres-5788679b46-4grkw              1/1     Running                  0              9d
ascend-postgres-backup-29944890-rskf7         0/1     Completed                0              2d9h
ascend-postgres-backup-29946330-s57zv         0/1     Completed                0              33h
ascend-postgres-backup-29947770-5nqxf         0/1     Completed                0              9h
fms-api-645959b687-wbh5s                      2/2     Running                  0              10m
fms-github-runner-5d7b895c95-vksgq            1/1     Running                  0              9d
fms-jazzworld-sonar-runner-8b96bd476-hnrsw    1/1     Running                  0              14d
fms-migrate-0a588b9443f2-4mcl9                0/1     Completed                0              26h
fms-migrate-20e4ef41499b-xhk8z                0/1     Completed                0              2d22h
fms-migrate-2856cfea3935-99222                0/1     Completed                0              10m
fms-migrate-310657ada363-ss78z                0/1     Completed                0              25h
fms-migrate-317ced9229b6-d64dn                0/1     Completed                0              2d1h
fms-migrate-63e3b0ab28d4-856c4                0/1     Completed                0              2d2h
fms-migrate-762ff5366d2a-kjv7l                0/1     Completed                0              28h
fms-migrate-7e25e6144a1a-jg44p                0/1     Completed                0              3h57m
fms-migrate-8d1d8a3ee658-wjqkm                0/1     Completed                0              15h
fms-migrate-ac8bc2594a00-lnm94                0/1     Completed                0              29h
fms-migrate-b0c2b601832c-kfc76                0/1     Completed                0              28h
fms-migrate-cb1bd519bef1-p66lq                0/1     Completed                0              2d1h
fms-migrate-cc80d580b6b9-vj8st                0/1     Completed                0              2d1h
fms-migrate-d39067263b79-m2qxs                0/1     Completed                0              46h
fms-sms-sink-5d4844c8f5-t5clk                 1/1     Running                  0              3h57m
fms-web-7476866c8f-zblxp                      1/1     Running                  0              10m
github-runner-1-build                         0/1     Completed                0              78d
github-runner-2-build                         0/1     Completed                0              78d
github-runner-9cc6445db-jkfph                 1/1     Running                  1 (14d ago)    26d
hp-volume-7gbmk                               1/1     Running                  0              9d
hp-volume-84z76                               1/1     Running                  0              28d
hp-volume-hm57d                               1/1     Running                  0              34d
jazzmin-api-64f4bc6cf6-m2twn                  1/1     Running                  0              4h57m
jazzmin-db-9d78d579d-c9gpd                    1/1     Running                  0              9d
jazzmin-db-backup-29944620-tmhnl              0/1     Completed                0              2d14h
jazzmin-db-backup-29946060-5xkrr              0/1     Completed                0              38h
jazzmin-db-backup-29947500-cgz56              0/1     Completed                0              14h
jazzmin-web-7b94c7b7dd-76l87                  1/1     Running                  0              4h57m
nucleus-api-197-build                         0/1     Completed                0              4h46m
nucleus-api-198-build                         0/1     Completed                0              3h1m
nucleus-api-199-build                         0/1     Completed                0              107m
nucleus-api-200-build                         0/1     Completed                0              76m
nucleus-api-201-build                         0/1     Completed                0              14m
nucleus-api-59d8dc567-6256m                   1/1     Running                  0              13m
nucleus-api-59d8dc567-k6fkq                   1/1     Running                  0              13m
nucleus-web-106-build                         0/1     Error                    0              20d
nucleus-web-107-build                         0/1     Error                    0              20d
nucleus-web-109-build                         0/1     Error                    0              20d
nucleus-web-198-build                         0/1     Completed                0              4h45m
nucleus-web-199-build                         0/1     Completed                0              3h1m
nucleus-web-200-build                         0/1     Completed                0              107m
nucleus-web-201-build                         0/1     Completed                0              75m
nucleus-web-202-build                         0/1     Completed                0              13m
nucleus-web-6f99df4f95-x4jsn                  1/1     Running                  0              11m
nucleus-web-6f99df4f95-xfn7l                  1/1     Running                  0              11m
nucleus-worker-7f67668f6f-6t9z9               1/1     Running                  0              11m
nucleus-worker-7f67668f6f-dt6l9               1/1     Running                  0              11m
nucleus-worker-7f67668f6f-g7rg4               1/1     Running                  0              11m
nucleus-worker-7f67668f6f-lxzlg               1/1     Running                  0              11m
people-nucleus-sonar-runner-7475d7bdb-fvlpg   1/1     Running                  23 (75m ago)   14d
perf-actions-runner-3-build                   0/1     Completed                0              19d
perf-actions-runner-4-build                   0/1     Completed                0              15d
perf-api-7f8fc57c89-rztxt                     1/1     Running                  0              10d
perf-github-runner-669f5f6d7d-gkt8k           1/1     Running                  0              15d
perf-voice-brain-74d5649f69-pzgmj             1/1     Running                  0              10d
perf-web-7776c6d865-45vt9                     1/1     Running                  0              10d
perf-worker-7864b86cf8-2fklq                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-4w6nv                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-4zlvf                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-5s8tq                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-66nhc                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-6lcpc                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-6nj8t                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-789vx                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-78gqw                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-79lb5                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-9kppk                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-9vzqb                  0/1     ContainerStatusUnknown   15 (9d ago)    10d
perf-worker-7864b86cf8-b9hqz                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-bsqc6                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-cpfbs                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-cxhpb                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-d4kvj                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-dvqxp                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-fg9sg                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-h6pgz                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-h9cjc                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-hflsm                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-j24br                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-lz4mx                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-mccg2                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-psl66                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-pzbwz                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-qzgst                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-s2jt5                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-sm7gp                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-snxpw                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-sxdxf                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-t4fjj                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-tnfpj                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-tnt2v                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-vxrhr                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-x2b9b                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-xls7z                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-xtdwp                  1/1     Running                  148 (9d ago)   9d
perf-worker-7864b86cf8-z4hb9                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-zrrq4                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-ztjph                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-ztmth                  0/1     ContainerStatusUnknown   0              9d
perf-worker-7864b86cf8-zv6ts                  0/1     ContainerStatusUnknown   0              9d
virt-launcher-hr-postgres-db01-584pk          1/1     Running                  0              9d
virt-launcher-hr-postgres-db02-c5xwb          1/1     Running                  0              34d
virt-launcher-hr-postgres-db03-rmchk          1/1     Running                  0              28d
Connection to 10.205.164.229 port 6432 [tcp/*] succeeded!
Unable to listen on port 5433: Listeners failed to create with the following errors: [unable to create listener: Error listen tcp4 127.0.0.1:5433: bind: address already in use unable to create listener: Error listen tcp6[::1]:5433: bind: address already in use]
error: unable to listen on any of the requested ports: [{5433 5432}]
cf1aa1fcc232372c4c6fa5e1ccf91de076cde98f        HEAD
d0d5eb2a8b8b5972bd805a62ec8e34d7e594c7ce        refs/heads/add-ascend-platform
873740d4d028097f035ce6c6bd8eb77201127bb9        refs/heads/ascend-admin-switch
9c319b207ee3e9ab5b67280ba0dc4fde5d7518eb        refs/heads/ascend-assess-polish
ac7d74a68f73e43b2609f45c81354f09cb157c61        refs/heads/ascend-assess-skills
ca5b32011516bfa704aec56d9bbe5588e68e5d9f        refs/heads/ascend-deploy-fix
8e5e937c26b2f9c7c3a2635f0616fd490dd11061        refs/heads/ascend-hub-sso
d11f945980467cb8e2d0e8595c7ed0ee6c767b6f        refs/heads/ascend-no-confirm
4ba374521a1ec54fde1eed26b233d71c99b1fb21        refs/heads/ascend-nucleus-link
de9616a3c1a2e50fe4c624cb17d45de5c11bf45e        refs/heads/ascend-on-nucleus
71f5d74b32f6e54f10ba2bca8188861ecd68f421        refs/heads/ascend-pipeline
10dcd7e04903be1b9d3effc061c591d17e2767d9        refs/heads/ascend-plan-today
74f018d9354c454fcbe6eff2cbb096eda8230f6a        refs/heads/ascend-plan-web-content
54a5e986dc6a1509c4ea9d0c08aa4e65da8ae5ea        refs/heads/ascend-public-url
1762cb62dbb828889f25167de7bff5d0bea4cb48        refs/heads/ascend-read-nucleus-direct
b2ed974921cc5578824d42215620bb0bf3c48ef2        refs/heads/ascend-real-roles
036015f42754476dd5423b93206d6559262943ad        refs/heads/ascend-sync-from-ld
4af1f58e705aa632b4da0c98b0c46e410608fc02        refs/heads/ci/dependabot-majors
98af0d3342f528f44f78f947420ef4c8aa9829ac        refs/heads/ci/monorepo-cicd
05506fa8ce4f557a1ee14c1d3cd453ea2dabd446        refs/heads/claude/elegant-edison-h78j27
6634db5404687fc919a73abf79d2edd6a2eb5cda        refs/heads/dependabot/docker/Offboarding_Buddy/backend/ob-images-858aabfd6e
3b4442d7255260ff322ead07ccf2b1438a10d99e        refs/heads/dependabot/github_actions/actions-4561e6c454
d88e671128bfe995985298047f8ba0189370e6a6        refs/heads/dependabot/github_actions/actions-c1c8dce492
17285bf206a329f7b704feb0988f43b071b127a3        refs/heads/dependabot/npm_and_yarn/Ascend/fast-xml-parser-5.12.1
f29fed0ca89a5d3244763cf31d04dbded68d97f1        refs/heads/dependabot/npm_and_yarn/Ascend/next-16.4.5
8fdab55a075e1af086fc42a18cdfb12117df4ff4        refs/heads/dependabot/npm_and_yarn/Ascend/sharp-0.35.5
a511054ce9784558b5e28b3e4a869b67d676efde        refs/heads/dependabot/npm_and_yarn/Ascend/source-map-js-1.2.4
f9211a27f642c8d8e7d04e293b4ed48d4037b5ed        refs/heads/dependabot/npm_and_yarn/Offboarding_Buddy/backend/cross-spawn-7.1.2
79dd5f5e029af61c8a76280d42fe050c5e339593        refs/heads/dependabot/npm_and_yarn/Offboarding_Buddy/backend/ob-backend-0bf0346342
3c79aef915594453b2f0959f13e8cb5750a04ba7        refs/heads/dependabot/npm_and_yarn/Offboarding_Buddy/backend/ob-backend-majors-71f2f24566
7faca0dd1dd9c7347d48d61dde8ae10810cc5124        refs/heads/dependabot/npm_and_yarn/Offboarding_Buddy/frontend/cross-spawn-7.1.2
237136a682c12e977111d32794f227f61e21eb8f        refs/heads/dependabot/npm_and_yarn/Offboarding_Buddy/frontend/ob-frontend-b3733b6f77
d009ceeb412c77e08cd9df532856478c4312a4b5        refs/heads/dependabot/npm_and_yarn/Offboarding_Buddy/frontend/ob-frontend-majors-8d1a8850d9
23898f2c546e5b061e2238de93d5ac991ce8c4fd        refs/heads/dependabot/npm_and_yarn/Performance/web/cross-spawn-7.1.2
cc9ec1dd97a3bc249500b63d34c81b1cfbecd2c8        refs/heads/dependabot/npm_and_yarn/Performance/web/minimatch-11.0.12
049cc46b3ceaf160e33eed8d5f38dd9bdcc37ff1        refs/heads/dependabot/npm_and_yarn/Performance/web/perf-web-44ad74f8af
1345126c1c8ba79b065577d72182a2feb02db94b        refs/heads/dependabot/npm_and_yarn/Performance/web/perf-web-majors-2edf5cc655
b013eef5014aa606fd7d06b8f9cd2205d978776a        refs/heads/dependabot/npm_and_yarn/Talent_Acquisition/frontend/cross-spawn-7.1.2
53884b4e6a46d93b896c4a1afefb02da20779902        refs/heads/dependabot/npm_and_yarn/Talent_Acquisition/frontend/minimatch-11.0.12
be7ede2c42aaba15f3166c3d857f93b82d11ede4        refs/heads/dependabot/npm_and_yarn/Talent_Acquisition/frontend/ta-frontend-7ec7e998cd
405edd4d8e36c64e188f30c79eb1df5f13580310        refs/heads/dependabot/npm_and_yarn/Talent_Acquisition/frontend/ta-frontend-majors-9cbb086604
5a12dd24cd120eeef359708baa73ad47663cd269        refs/heads/dependabot/pip/Performance/backend/anthropic-eq-2.14.star
9410ad13a791e364b59b9d77acdd5cbb18dc3410        refs/heads/dependabot/pip/Performance/backend/fastapi-eq-0.165.star
76a3a64ce035122d82ab33dacba84cefea848549        refs/heads/dependabot/pip/Performance/backend/fastapi-gte-0.142-and-lt-0.163
9230b6ab0f2257a5e6feef59b0a068297ed182b0        refs/heads/dependabot/pip/Performance/backend/perf-backend-caa4754af4
167e2436d8dba92e9ba17255c53b00877b1747fa        refs/heads/dependabot/pip/Performance/backend/pydantic-settings-gte-2.15-and-lt-2.17
3e9d52ff8465a6605d4df9615c123f94cd4c7d66        refs/heads/dependabot/pip/Performance/backend/pytest-gte-9.1-and-lt-9.3
0d8f7233f1f0ba704e7b462d6da9993960cb616c        refs/heads/dependabot/pip/Performance/backend/uvicorn-eq-0.55.star
db89ae498d075e4f78c9c8b8f9edc900e52f4864        refs/heads/dependabot/pip/Talent_Acquisition/backend/boto3-gte-1.44.13
7403ca553a5ff345d5014c015db50e7f9bb8ab20        refs/heads/dependabot/pip/Talent_Acquisition/backend/boto3-gte-1.44.2
599ea6631ff96ef525acd1869cc7de0951586adc        refs/heads/dependabot/pip/Talent_Acquisition/backend/fastapi-gte-0.165.0
7b67d5a5450bdbf8b784777a64bce0f127e65cad        refs/heads/dependabot/pip/Talent_Acquisition/backend/psycopg-gte-3.3.9
9efdc0042eddf25d3b180400a3d32aaef6088af5        refs/heads/dependabot/pip/Talent_Acquisition/backend/pymssql-gte-2.4.6
9ead6bfff0b69912ecc7477a837e58d48477672d        refs/heads/dependabot/pip/Talent_Acquisition/backend/pypdf-gte-7.2.0
1388115993b8a077fa5dda258a2f48800a1a942e        refs/heads/dependabot/pip/Talent_Acquisition/backend/python-multipart-gte-0.0.34
972e6a5e701b5a315a2d3c3bdbbe1c246858ff40        refs/heads/dependabot/pip/Talent_Acquisition/backend/uvicorn-gte-0.54.0
c18bf38842802b59cde81a0840a96b0cd31e26da        refs/heads/dependabot/pip/Talent_Acquisition/backend/uvicorn-gte-0.55.0
dfb69f84b6051e7bf172647981b08407b6b2d487        refs/heads/deps/perf-backend
0aaa564cef26284ba24aabd1023e80e1b359586a        refs/heads/deps/ta-backend
9888cf39ce87688c840f60ec2806f196414bfbe6        refs/heads/dev/compose
1e83809c695fe15229096207bc30b9a424dc3f5f        refs/heads/docs-readme-ascend
d3e7d97a1e4fa32e1916661b37c34e520e5ada01        refs/heads/docs/nucleus-direction
eddf72f6a9770ab365d8ae67c7b50c5e0a021810        refs/heads/feat/external-postgres
72e402c0d0cc4c2d39107afa03b6ec22553f2f91        refs/heads/feat/guest-apply
2b89cd9d342b682180e66d91b421d7d31f225a52        refs/heads/fix/ats-no-reject-on-error
9a9735a123254cf8d5514fb953e9258a780f9ab2        refs/heads/fix/moxiv-results-in-db
9c290f8bd853051e251dcd3cd2f665db137d970d        refs/heads/fix/resume-upload-stuck
0a44eac90f29cca422388082970e929ca6777475        refs/heads/fix/ta-audit-what-ships
6720e95206eb98a836cf5bbcd917f4d8b8ce5760        refs/heads/fix/ta-hooks
dccd30efde3fa3e41790e2ed80024b8f19f56cca        refs/heads/fix/ta-pymssql-floor
6ecaede0f6f0598af40a1658b0a5487483febfbf        refs/heads/fix/ta-web-build
cf1aa1fcc232372c4c6fa5e1ccf91de076cde98f        refs/heads/main
d46e02bc8b97264b334defe3cb2c190cc8af4ebb        refs/heads/ob-disclaimer
a4d17c7012b1e5d9b05f33aa88aa2dc5584adefb        refs/heads/ob-disclaimer-text
29735a063579731005e9be1790b11c92f847fcd5        refs/heads/ob-exit-record-redaction
b825363a05acba8c728d424829aa887e3d99bfe2        refs/heads/ob-fix-assistant-injection-and-input-validation
1da75511430bde825092c1be86f3f4e79b512610        refs/heads/ob-fix-disclosure-access-er
afbed4ed6097af12860ba2a0186e60a6897e9e50        refs/heads/ob-interview-stop-button
5b8d8e5cc821bd7fa1e834a43c23edc8e05a4fec        refs/heads/ob-journey-copy-fixes
1e45fe7fa9cf8015afb275ea08a714ced5fe44f4        refs/heads/ob-logout-reliable
16bc6709ff89b3f585e466007d4abaa4804eee0b        refs/heads/ob-session-termination
4d373914d3f8d582081866275c3309591d8427f2        refs/heads/ob-signout-oneclick
9cab26103911c7c612d5ec1b9db6396c699ee9bd        refs/heads/ob-tenure-and-idle-session
2ae664f70dd4ae26a2d423a7a50ebff218f4e8ae        refs/heads/ob-tenure-strict
3c99190611c3c8d4e271b2fd952c1a6efa85fd9f        refs/heads/perf/alex-rename
1f717bf4a7351f2e271f714525e19f78a296eba1        refs/heads/perf/deps-2026-11
0ce3e014066a24db1592930c64a3c96abbefef42        refs/heads/perf/no-wake-word
645c82de28ac22868672146c9e6f8e025d7956f4        refs/heads/perf/tidy-and-audit
e7c4b040c47538a8618c9a6d167f9423ac1ef4e9        refs/heads/ta-admin-nucleus-house
06d36130b4472da21eb1cb222472d60cfd7ae9d1        refs/heads/ta-ai-monitoring-complete
97949cf8221ebeef762d280e32f9ff8233aeaacc        refs/heads/ta-alex-limits
ca0a7abb885b891bd0ce69357a9239032ee43c15        refs/heads/ta-alex-product-guide
1582b8e131fcd0aa65cb729192552101e7502bd6        refs/heads/ta-alex-spoken-replies
4917cb2c9c672c50d860d99d49a2f57e1493cfa7        refs/heads/ta-apply-form-copy-cleanup
0ef4bd5c9e1d086d6b8f23d6edc931e9b96368e5        refs/heads/ta-apply-url-fix
ff972651bc04b34130d1c95ef3a334612e8839e8        refs/heads/ta-approvals-flow
ba8da20d246933a971ad5ffe980cf820aec1d47e        refs/heads/ta-ats-robust-scoring
97d67f0eba24a9b49d397b405669a7d5c7211ec8        refs/heads/ta-auto-schedule-panel
7ff5458043cc4f38c16b65a3ced955749309680e        refs/heads/ta-brand-pages
9fd5c32c4a283b448d2a703a48bd7059b0a5273b        refs/heads/ta-candidates-role-filter
1c06b3767339586d5b26e390d50feb69c87fcc2c        refs/heads/ta-chat-interviewer-picker
c45214c348b391c9fe94bdfb7157718a3cdb014b        refs/heads/ta-db-browser
c790158e274366390279a6cbde4963144d09ecae        refs/heads/ta-db-fields
ca8d16c38694a7275de2e445993b5e54805ba26d        refs/heads/ta-db-write-all
b8bd62b00467e0e1f9d8fbf1e23d3037a8dc4aca        refs/heads/ta-delete-candidate
7ed1321af26543c2dad7d0bf90f81f0bd7a8e28c        refs/heads/ta-demo-cleanup
5d2d3b2f45264e7a875ef0b5a627b57d10143807        refs/heads/ta-email-branding
5a1e2264eea7e4e540a714a7e143640e3daaa235        refs/heads/ta-enable-sms
d6df94051e5d5ca8cba08caed7edb8b595796300        refs/heads/ta-fast-otp
00acc00ab10d1fe6d7855d228f78534d736c2702        refs/heads/ta-fix-action-log-500
6c74295279902ba7111ebeefd10d3236a9845750        refs/heads/ta-fix-apply-page-button
0cee8293cb2a8cf8c6a0fff6ffb2623c8965a408        refs/heads/ta-fix-approve-publish
8b5f8f38738ab6da651c65cab80c49c90d0f59e6        refs/heads/ta-fix-automation-crash
ec33762f9ffed73b96fd72ec73b0e1374a5200c4        refs/heads/ta-fix-broken-links
a95107ef32a1cbaeaa3f13f0b57bc58964e35925        refs/heads/ta-fix-cq-invite-deliverability
1537c98afe8de7e46923432a3d003bff4e3c8020        refs/heads/ta-fix-large-model-id
4c455cc7a564d55f4613907fb9ee0b13f48d8082        refs/heads/ta-fix-linkedin-toggle-500
a1894837ed738be547debd11343a2cc13929367c        refs/heads/ta-fix-slot-picker-tz
25bcf3954a7248b0ae98b0ae35dc13c75c283b46        refs/heads/ta-fix-web-build-base-image
3e754d73142a1ea0c4785421ce8b67fefed5cc47        refs/heads/ta-fixed-company-intro
6f31021fd09341b1ebfda72edabda14d794748a4        refs/heads/ta-frontend-audit-fix
89c433c7cf608acc5bd8461cbbd8ef7f15585aa7        refs/heads/ta-gitex-guided-tour
2a8103df927533c187fd484e7ba1bbe51bca2548        refs/heads/ta-gitex-tour-fixes
9e56d847c007f7085074e8cf164307d822f6e85e        refs/heads/ta-gitex-tour-fixes-2
ab2c53b94b4aaee6388a1b326425dcc22bb76dc9        refs/heads/ta-gitex-tour-fixes-3
ece19fbf89cb9fe7cb9fb5e7392b10685facc9e0        refs/heads/ta-grant-admin-talha
9fd5c32c4a283b448d2a703a48bd7059b0a5273b        refs/heads/ta-hiring-overview
34fd20492ed0f625cf5044b7cc3fef66abcc8e42        refs/heads/ta-hr-data-sync
8135a906a6bbace323b6556ee33a1da49832481d        refs/heads/ta-hr-sync-onboarding
48059c403b6c550772c9b2be6fc247df7fffb87c        refs/heads/ta-hub-and-wordmark
0ed1d824c7fbfa023096e9e49b695cc71c9f3075        refs/heads/ta-hub-instant
78fa9b27fdc2f45eca4bd7e7c91694647f3c5a21        refs/heads/ta-hub-offboarding-link
a5339ac02acf807d0dabb20c19645ea46eb3211e        refs/heads/ta-hub-visits
5acb3cfb30bb5b6ce526646973bbddb9c75a5ba0        refs/heads/ta-internal-candidates-shown-count
c7001d7397522ea4dfa43f74c4edcab03454246c        refs/heads/ta-internal-link-base
94b13fbbf4e095d9b6d573906fa6041e51cc2810        refs/heads/ta-interviewer-picker
5cc7c4fd595fbef4a320835f10202d4e83020c24        refs/heads/ta-job-company-intro
2f0788727b2775d7218dfb93804782fe3626596a        refs/heads/ta-landing-glow-waves
9a2dee487a3d719900c9d219f46e7bd9fbbd3a75        refs/heads/ta-landing-match-ref
05dfb2aba8d1dff35b4ab943ec445248c8bd8602        refs/heads/ta-landing-motion
e3732a3d9abc7ecbc63887ef860b68b80688931f        refs/heads/ta-landing-nav-tweaks
8299cbd88afe9e138f2d05def2d66a6bd9b02888        refs/heads/ta-landing-polish
a53ffa3b5629cd3f4dedb3aa275fe8667ce8dfc1        refs/heads/ta-landing-redesign
14a409c4dd2eb9daa13824c458ec8cbd16e17972        refs/heads/ta-linkedin-exclude-button
61e0d23921c1a1ae1df19caf73c41dd97741c1ff        refs/heads/ta-linkedin-mapping-and-job-delete
861e8d9c6c01b385d9a61ec900237beaa78faba3        refs/heads/ta-logs-house-v2
8093745c4dfa83befcc0b80d8b36d3c9d9014dd3        refs/heads/ta-manual-stage-gates
57ada69f8d7ca4aaf1e9ef66b3021540a005eb6e        refs/heads/ta-marketplace-real-employee-matching
46d6a4b7eebdc75f22776f8d2b650d3db5f7bdb8        refs/heads/ta-navigation-context
31ef55e487498d12946025bf6271c7383d6446c0        refs/heads/ta-notifications
e2b03df959c1e77b528d05a9e24bd803b1e9141c        refs/heads/ta-offboarding-sso
a4495d6f769850d5814b11ffb50af17f80662ce9        refs/heads/ta-panel-auto-evaluate
93fd4596b20fd59da4c224ecaf61a549252ca453        refs/heads/ta-people-permissions-logs
7de7002ed755912151ed9221370090bb42202a4c        refs/heads/ta-permissions-any-feature
7bb308b1852a3290895636dc08598141f3bbfe95        refs/heads/ta-pillar-nav
080843bd74423bc344ffe246ba892e8bbdd69e57        refs/heads/ta-pipeline-cards-jobs-teams
30b0185c180d4843f964789872d9c6f6afd1213a        refs/heads/ta-pipeline-fit-and-feedback
f0f6256b530ab43810853de85653806039e4c382        refs/heads/ta-portal-ux
67bc34eb41c36a659a527c5985478ebe61e5594a        refs/heads/ta-postings-state-and-delete-req
1b273da7547147e41f129fb08307a73b5755064b        refs/heads/ta-rbac-roles
fb1f2aec9c76b43a28a4bc087a2df05379e67b6b        refs/heads/ta-remove-candidate-account
67cdbd7dff3ba10fe765a2ee64898a18ec2ef96b        refs/heads/ta-remove-demo-data
4537c042e428009a4bb98bdf87253794746dd431        refs/heads/ta-remove-help-center
2e87630474e0c64fcaebe5e72a6c3c1abd52c76e        refs/heads/ta-remove-house-tab
87c56a9b1d9ba8301cc46d5717fab8f0ae9bc4b0        refs/heads/ta-rename-moxiv-stage
22f860e4f78b934df59a8d14f387a5ad3dffa77b        refs/heads/ta-req-competencies
33d810357ffe8c0105534b6f49494949f7ef015a        refs/heads/ta-requisition-handoff
b2fbf2e2dbaf965bc71f0d71c5da0b69e9865eb5        refs/heads/ta-resignation-approval
95ac78c59b3a3e5074ab77e0d8cd87327a0c3e95        refs/heads/ta-resume-parse-faster-complete
798cf1cf23ec88ecb659e12d433e28133de93087        refs/heads/ta-resume-upload-autofill
17f34d9191227a26970555f2ee721fc1977d8037        refs/heads/ta-scheduling-waf-tabs
44c1df9204dec614ca73686c6badc250aacaa1d8        refs/heads/ta-screen-on-apply
3cac0f5bdbc9235c9c4e0e27df66c44a07e1a66d        refs/heads/ta-single-login
58c0fc0548eec9a1a66afffbba5d584edc8ca653        refs/heads/ta-skills-taxonomy
ebd420c1e8a736cceaf71de0691a2b80ec6cb200        refs/heads/ta-unify-email-transport
54fa77760ed14ecd0d12ce16c6a19f7b592da568        refs/heads/ta-vacancy-labels
00419bb74664b9b64037db05d0a3b8f140e597f2        refs/heads/ta-why-jazz-fixed-text
07ab33477a04909417d09e0cac3fb532bcf5a6b1        refs/heads/ta/alex-tap-to-talk
72831394bec36944068880bfd8ab488ae9df33b4        refs/heads/ta/hub-tiles
afac428ae03a958dc52668211bfb32fdedc356c3        refs/heads/talent-acquisition
98af0d3342f528f44f78f947420ef4c8aa9829ac        refs/pull/1/head
35625c337b6db736e24316adefa67072e44d7ad5        refs/pull/10/head
4917cb2c9c672c50d860d99d49a2f57e1493cfa7        refs/pull/100/head
ba8da20d246933a971ad5ffe980cf820aec1d47e        refs/pull/101/head
44c1df9204dec614ca73686c6badc250aacaa1d8        refs/pull/102/head
1537c98afe8de7e46923432a3d003bff4e3c8020        refs/pull/103/head
645c82de28ac22868672146c9e6f8e025d7956f4        refs/pull/104/head
97d67f0eba24a9b49d397b405669a7d5c7211ec8        refs/pull/105/head
2b89cd9d342b682180e66d91b421d7d31f225a52        refs/pull/106/head
9a9735a123254cf8d5514fb953e9258a780f9ab2        refs/pull/107/head
a1894837ed738be547debd11343a2cc13929367c        refs/pull/108/head
a4495d6f769850d5814b11ffb50af17f80662ce9        refs/pull/109/head
7bdd264f0a4b86bb376d487867b3bae27960ab66        refs/pull/11/head
8093745c4dfa83befcc0b80d8b36d3c9d9014dd3        refs/pull/110/head
a53ffa3b5629cd3f4dedb3aa275fe8667ce8dfc1        refs/pull/111/head
94b13fbbf4e095d9b6d573906fa6041e51cc2810        refs/pull/112/head
6f31021fd09341b1ebfda72edabda14d794748a4        refs/pull/113/head
8299cbd88afe9e138f2d05def2d66a6bd9b02888        refs/pull/114/head
5cc7c4fd595fbef4a320835f10202d4e83020c24        refs/pull/115/head
7ff5458043cc4f38c16b65a3ced955749309680e        refs/pull/116/head
1c06b3767339586d5b26e390d50feb69c87fcc2c        refs/pull/117/head
9a2dee487a3d719900c9d219f46e7bd9fbbd3a75        refs/pull/118/head
48059c403b6c550772c9b2be6fc247df7fffb87c        refs/pull/119/head
972e6a5e701b5a315a2d3c3bdbbe1c246858ff40        refs/pull/12/head
e3732a3d9abc7ecbc63887ef860b68b80688931f        refs/pull/120/head
f0f6256b530ab43810853de85653806039e4c382        refs/pull/121/head
2f0788727b2775d7218dfb93804782fe3626596a        refs/pull/122/head
58c0fc0548eec9a1a66afffbba5d584edc8ca653        refs/pull/123/head
05dfb2aba8d1dff35b4ab943ec445248c8bd8602        refs/pull/124/head
30b0185c180d4843f964789872d9c6f6afd1213a        refs/pull/125/head
22f860e4f78b934df59a8d14f387a5ad3dffa77b        refs/pull/126/head
ca0a7abb885b891bd0ce69357a9239032ee43c15        refs/pull/127/head
78a4af3d82262d3c9b6cfec57f426f4dc976e4fd        refs/pull/128/head
1582b8e131fcd0aa65cb729192552101e7502bd6        refs/pull/129/head
f56214a5bc2ff9bb44eb440f86f2bb5b30c62e05        refs/pull/13/head
080843bd74423bc344ffe246ba892e8bbdd69e57        refs/pull/130/head
e7c4b040c47538a8618c9a6d167f9423ac1ef4e9        refs/pull/131/head
26c986c279592c07a3766952fffb70cda31bf53d        refs/pull/132/head
068c226f3763b84d00744c04be75d82f0ed93a9b        refs/pull/133/head
20c003eba31d175682c243e61526d2dd66599da6        refs/pull/134/head
861e8d9c6c01b385d9a61ec900237beaa78faba3        refs/pull/135/head
2e87630474e0c64fcaebe5e72a6c3c1abd52c76e        refs/pull/136/head
9fd5c32c4a283b448d2a703a48bd7059b0a5273b        refs/pull/137/head
ec33762f9ffed73b96fd72ec73b0e1374a5200c4        refs/pull/138/head
ff972651bc04b34130d1c95ef3a334612e8839e8        refs/pull/139/head
fc8c4ded21e8f08ad57c73ed942760fdac69740c        refs/pull/14/head
54fa77760ed14ecd0d12ce16c6a19f7b592da568        refs/pull/140/head
46d6a4b7eebdc75f22776f8d2b650d3db5f7bdb8        refs/pull/141/head
8b5f8f38738ab6da651c65cab80c49c90d0f59e6        refs/pull/142/head
7ed1321af26543c2dad7d0bf90f81f0bd7a8e28c        refs/pull/143/head
ece19fbf89cb9fe7cb9fb5e7392b10685facc9e0        refs/pull/144/head
0ef4bd5c9e1d086d6b8f23d6edc931e9b96368e5        refs/pull/145/head
78fa9b27fdc2f45eca4bd7e7c91694647f3c5a21        refs/pull/146/head
0ed1d824c7fbfa023096e9e49b695cc71c9f3075        refs/pull/147/head
97949cf8221ebeef762d280e32f9ff8233aeaacc        refs/pull/148/head
a5339ac02acf807d0dabb20c19645ea46eb3211e        refs/pull/149/head
9efdc0042eddf25d3b180400a3d32aaef6088af5        refs/pull/15/head
e2b03df959c1e77b528d05a9e24bd803b1e9141c        refs/pull/150/head
31ef55e487498d12946025bf6271c7383d6446c0        refs/pull/151/head
4537c042e428009a4bb98bdf87253794746dd431        refs/pull/152/head
67cdbd7dff3ba10fe765a2ee64898a18ec2ef96b        refs/pull/153/head
f696b77ddc92c45d1629690e976ff3e98e13d6b4        refs/pull/154/head
46593eefd7a381b29f5589596cdf258dc13b9e39        refs/pull/155/head
a511054ce9784558b5e28b3e4a869b67d676efde        refs/pull/156/head
22b324e8e6605aca135b535af4b3ec0e9e06f0eb        refs/pull/156/merge
8fdab55a075e1af086fc42a18cdfb12117df4ff4        refs/pull/157/head
9f2614e0c287aa2e9137149644f810be17986ee3        refs/pull/157/merge
f29fed0ca89a5d3244763cf31d04dbded68d97f1        refs/pull/158/head
b082bfcda111ffdc666c09428fd977be43d0dce5        refs/pull/158/merge
8e5e937c26b2f9c7c3a2635f0616fd490dd11061        refs/pull/159/head
3e9d52ff8465a6605d4df9615c123f94cd4c7d66        refs/pull/16/head
3e754d73142a1ea0c4785421ce8b67fefed5cc47        refs/pull/160/head
0cee8293cb2a8cf8c6a0fff6ffb2623c8965a408        refs/pull/161/head
34fd20492ed0f625cf5044b7cc3fef66abcc8e42        refs/pull/162/head
c45214c348b391c9fe94bdfb7157718a3cdb014b        refs/pull/163/head
6c74295279902ba7111ebeefd10d3236a9845750        refs/pull/164/head
00419bb74664b9b64037db05d0a3b8f140e597f2        refs/pull/165/head
14a409c4dd2eb9daa13824c458ec8cbd16e17972        refs/pull/166/head
4c455cc7a564d55f4613907fb9ee0b13f48d8082        refs/pull/167/head
c790158e274366390279a6cbde4963144d09ecae        refs/pull/168/head
67bc34eb41c36a659a527c5985478ebe61e5594a        refs/pull/169/head
4ac00ca8d79a6dea33c796e7a9c81a0565c95eb7        refs/pull/17/head
ca8d16c38694a7275de2e445993b5e54805ba26d        refs/pull/170/head
87c56a9b1d9ba8301cc46d5717fab8f0ae9bc4b0        refs/pull/171/head
ebd420c1e8a736cceaf71de0691a2b80ec6cb200        refs/pull/172/head
00acc00ab10d1fe6d7855d228f78534d736c2702        refs/pull/173/head
b8bd62b00467e0e1f9d8fbf1e23d3037a8dc4aca        refs/pull/174/head
a95107ef32a1cbaeaa3f13f0b57bc58964e35925        refs/pull/175/head
8135a906a6bbace323b6556ee33a1da49832481d        refs/pull/176/head
fb1f2aec9c76b43a28a4bc087a2df05379e67b6b        refs/pull/177/head
3cac0f5bdbc9235c9c4e0e27df66c44a07e1a66d        refs/pull/178/head
57ada69f8d7ca4aaf1e9ef66b3021540a005eb6e        refs/pull/179/head
a47b37e55e12bb3f4316d396c9cee5ee61ca9e50        refs/pull/18/head
71f5d74b32f6e54f10ba2bca8188861ecd68f421        refs/pull/180/head
5acb3cfb30bb5b6ce526646973bbddb9c75a5ba0        refs/pull/181/head
ca5b32011516bfa704aec56d9bbe5588e68e5d9f        refs/pull/182/head
17f34d9191227a26970555f2ee721fc1977d8037        refs/pull/183/head
5a1e2264eea7e4e540a714a7e143640e3daaa235        refs/pull/184/head
c7001d7397522ea4dfa43f74c4edcab03454246c        refs/pull/185/head
51565e68c54165696c76411a71537a99b5d7123e        refs/pull/186/head
1e83809c695fe15229096207bc30b9a424dc3f5f        refs/pull/187/head
d05320a91c932f8e84a5e47d937750369b86d502        refs/pull/187/merge
54a5e986dc6a1509c4ea9d0c08aa4e65da8ae5ea        refs/pull/188/head
de9616a3c1a2e50fe4c624cb17d45de5c11bf45e        refs/pull/189/head
716224a0ee714683733544f68c60f7367f20f63d        refs/pull/19/head
4ba374521a1ec54fde1eed26b233d71c99b1fb21        refs/pull/190/head
89c433c7cf608acc5bd8461cbbd8ef7f15585aa7        refs/pull/191/head
2a8103df927533c187fd484e7ba1bbe51bca2548        refs/pull/192/head
9e56d847c007f7085074e8cf164307d822f6e85e        refs/pull/193/head
ab2c53b94b4aaee6388a1b326425dcc22bb76dc9        refs/pull/194/head
873740d4d028097f035ce6c6bd8eb77201127bb9        refs/pull/195/head
b2ed974921cc5578824d42215620bb0bf3c48ef2        refs/pull/196/head
1762cb62dbb828889f25167de7bff5d0bea4cb48        refs/pull/197/head
036015f42754476dd5423b93206d6559262943ad        refs/pull/198/head
f4eb34382d6d8739eb3f60aac08e29f508e43bac        refs/pull/198/merge
d11f945980467cb8e2d0e8595c7ed0ee6c767b6f        refs/pull/199/head
d88e671128bfe995985298047f8ba0189370e6a6        refs/pull/2/head
167e2436d8dba92e9ba17255c53b00877b1747fa        refs/pull/20/head
ac7d74a68f73e43b2609f45c81354f09cb157c61        refs/pull/200/head
1da75511430bde825092c1be86f3f4e79b512610        refs/pull/201/head
9c319b207ee3e9ab5b67280ba0dc4fde5d7518eb        refs/pull/202/head
b825363a05acba8c728d424829aa887e3d99bfe2        refs/pull/203/head
16bc6709ff89b3f585e466007d4abaa4804eee0b        refs/pull/204/head
10dcd7e04903be1b9d3effc061c591d17e2767d9        refs/pull/205/head
74f018d9354c454fcbe6eff2cbb096eda8230f6a        refs/pull/206/head
29735a063579731005e9be1790b11c92f847fcd5        refs/pull/207/head
79dd5f5e029af61c8a76280d42fe050c5e339593        refs/pull/208/head
a5d05a274f7daa2da106c9eb60798826719d65b8        refs/pull/208/merge
3b4442d7255260ff322ead07ccf2b1438a10d99e        refs/pull/209/head
025bb1785231d4122f4bac1df482e0e0e8719af2        refs/pull/209/merge
7cd927588d9acc5e401cbb58809b3031aede6fc3        refs/pull/21/head
6634db5404687fc919a73abf79d2edd6a2eb5cda        refs/pull/210/head
46fb1df57d5f8e808b65a03541bd0f781b191b2b        refs/pull/210/merge
237136a682c12e977111d32794f227f61e21eb8f        refs/pull/211/head
4ad22ad64eda71a297da99618c4f20ad7374d038        refs/pull/211/merge
c18bf38842802b59cde81a0840a96b0cd31e26da        refs/pull/212/head
183d243ea53530a4d939de4478d6de1532672105        refs/pull/212/merge
9ead6bfff0b69912ecc7477a837e58d48477672d        refs/pull/213/head
a2bd96348f649bcb000ace05d05aa1ab40038ad9        refs/pull/213/merge
9230b6ab0f2257a5e6feef59b0a068297ed182b0        refs/pull/214/head
92b59d9365ab1483128474d0d3a389a7cfdb062c        refs/pull/214/merge
1388115993b8a077fa5dda258a2f48800a1a942e        refs/pull/215/head
e661ab54ff94c8a9b472de0886dc06d74bd255da        refs/pull/215/merge
be7ede2c42aaba15f3166c3d857f93b82d11ede4        refs/pull/216/head
f719c46e73bab252a60d22ebf2aeed40082d78ea        refs/pull/216/merge
db89ae498d075e4f78c9c8b8f9edc900e52f4864        refs/pull/217/head
18c57c8fbd6c66c6c7b635d3469e55026206f01b        refs/pull/217/merge
599ea6631ff96ef525acd1869cc7de0951586adc        refs/pull/218/head
92bd37572204332c3ae350c5a7965085699b97da        refs/pull/218/merge
9410ad13a791e364b59b9d77acdd5cbb18dc3410        refs/pull/219/head
ceb860a5f2da78b13e60c987a25cbb16642f97a2        refs/pull/219/merge
fb5ef168261b265a4f748a36c7e512b8e64a7836        refs/pull/22/head
5a12dd24cd120eeef359708baa73ad47663cd269        refs/pull/220/head
d07b62e3a43129961170035f939cf5faff01dda0        refs/pull/220/merge
0d8f7233f1f0ba704e7b462d6da9993960cb616c        refs/pull/221/head
61af87dff80e3f560347ac6613d0a8f384cf4f01        refs/pull/221/merge
049cc46b3ceaf160e33eed8d5f38dd9bdcc37ff1        refs/pull/222/head
ddde740d946ce29c40d160a24215e00ed1cf8de4        refs/pull/222/merge
3c79aef915594453b2f0959f13e8cb5750a04ba7        refs/pull/223/head
bcfdf311a870385096220e28b205f1dce8f54eba        refs/pull/223/merge
d009ceeb412c77e08cd9df532856478c4312a4b5        refs/pull/224/head
617f92c9128280a06271fb1b2b2e29fdde3f217b        refs/pull/224/merge
1345126c1c8ba79b065577d72182a2feb02db94b        refs/pull/225/head
89c632f7fc17638c374561e408f62e878f1fc858        refs/pull/225/merge
405edd4d8e36c64e188f30c79eb1df5f13580310        refs/pull/226/head
38509073a37e31eef0e3e9dc0fffca5bb65dbef0        refs/pull/226/merge
1e45fe7fa9cf8015afb275ea08a714ced5fe44f4        refs/pull/227/head
9cab26103911c7c612d5ec1b9db6396c699ee9bd        refs/pull/228/head
2ae664f70dd4ae26a2d423a7a50ebff218f4e8ae        refs/pull/229/head
b0cd7f01d1104e5dd11f180df231a1e880914375        refs/pull/23/head
4d373914d3f8d582081866275c3309591d8427f2        refs/pull/230/head
53884b4e6a46d93b896c4a1afefb02da20779902        refs/pull/231/head
9c268de489a15c90821210d803a7a4a452149e63        refs/pull/231/merge
cc9ec1dd97a3bc249500b63d34c81b1cfbecd2c8        refs/pull/232/head
ffdb1cf48a0da2fb2139cec90db32d8ceba722b4        refs/pull/232/merge
d46e02bc8b97264b334defe3cb2c190cc8af4ebb        refs/pull/233/head
a4d17c7012b1e5d9b05f33aa88aa2dc5584adefb        refs/pull/234/head
d6df94051e5d5ca8cba08caed7edb8b595796300        refs/pull/235/head
afbed4ed6097af12860ba2a0186e60a6897e9e50        refs/pull/236/head
93fd4596b20fd59da4c224ecaf61a549252ca453        refs/pull/237/head
23898f2c546e5b061e2238de93d5ac991ce8c4fd        refs/pull/238/head
edce9fd10822ca4f66b520439721ad1af1b0fc9c        refs/pull/238/merge
17285bf206a329f7b704feb0988f43b071b127a3        refs/pull/239/head
336aef8f58b83aebdbfd7cc1b1d1319efb9037ac        refs/pull/239/merge
01bc6177e81b9d8a702d02a91f924e417d7af77c        refs/pull/24/head
b013eef5014aa606fd7d06b8f9cd2205d978776a        refs/pull/240/head
0bc5e0c4bbc5bab5724ea7aba63d3fdd49162a06        refs/pull/240/merge
7faca0dd1dd9c7347d48d61dde8ae10810cc5124        refs/pull/241/head
ed5f9fdd7dd1dbb143ad85fbec83eba58fcdc01b        refs/pull/241/merge
f9211a27f642c8d8e7d04e293b4ed48d4037b5ed        refs/pull/242/head
ba473ed39883160dc4f7996ae4f57b7cdc9d71bb        refs/pull/242/merge
7de7002ed755912151ed9221370090bb42202a4c        refs/pull/243/head
5b8d8e5cc821bd7fa1e834a43c23edc8e05a4fec        refs/pull/244/head
06d36130b4472da21eb1cb222472d60cfd7ae9d1        refs/pull/245/head
f9fca8e21a0c943a8123dc60711300528930147d        refs/pull/246/head
05dbc8cac9096f2a334084b76a57fa3444214301        refs/pull/247/head
c85b25d888a8c87566706d90a8bbed63367699df        refs/pull/248/head
33d810357ffe8c0105534b6f49494949f7ef015a        refs/pull/249/head
18d5901f03c72f1ae080c90d7ca4db6fd71e519b        refs/pull/25/head
5b33815532e6f47b95bd0ebab2bf5526a6ec96fc        refs/pull/26/head
74de417cf9d92f8275157a1a09d000e75752574b        refs/pull/27/head
1f0df3f8be4d5f00f3021f7028743eff0baf7bd4        refs/pull/28/head
9bc20dc305b07c0d9df4cd2c5d2d110eab2f21a6        refs/pull/29/head
642d63fffb251b0a484b57366800c01774deecd4        refs/pull/3/head
01e37cf56dd3b3cc6b716bf096b727b1047c5245        refs/pull/30/head
5d724afb295edbcd631238a9e59600de48bec79a        refs/pull/31/head
1fac55a9a9c4fbc64cd1efca54bdbf7f98ce15e7        refs/pull/32/head
2cab87e0317cf0c6a0ee54f596b46ed6aa4b2c93        refs/pull/33/head
7403ca553a5ff345d5014c015db50e7f9bb8ab20        refs/pull/34/head
fc1b7f53672d7e1dc743f76813ba44eff288fb21        refs/pull/35/head
afac428ae03a958dc52668211bfb32fdedc356c3        refs/pull/36/head
2a4098839a1df3f402247ad12945449fb776c85b        refs/pull/37/head
7e9bb0fe0cf5bb562757f4d361d66cec5bdec8a9        refs/pull/38/head
bd894b8d62ed67eab9b2b5ef7e7849b1940b24f9        refs/pull/39/head
c028fe2393aa886efc6baa3379414df7bde69283        refs/pull/4/head
35d8ef41d256b6de94f830a32d5d59fca3f33dc7        refs/pull/40/head
eecb00c36a6f2972d06028c448553f11caebc48c        refs/pull/41/head
9888cf39ce87688c840f60ec2806f196414bfbe6        refs/pull/42/head
6ecaede0f6f0598af40a1658b0a5487483febfbf        refs/pull/43/head
7bb308b1852a3290895636dc08598141f3bbfe95        refs/pull/44/head
0aaa564cef26284ba24aabd1023e80e1b359586a        refs/pull/45/head
dfb69f84b6051e7bf172647981b08407b6b2d487        refs/pull/46/head
6720e95206eb98a836cf5bbcd917f4d8b8ce5760        refs/pull/47/head
7b67d5a5450bdbf8b784777a64bce0f127e65cad        refs/pull/48/head
c5d20693ca25d8dde21cedabc4e8df479f01a3be        refs/pull/49/head
923353815462cdf786b7dda2b02fbd4b556da197        refs/pull/5/head
bd1eac66538c415ef00cbf9f0895913f96439903        refs/pull/50/head
853c1705550fa459f54dadd7573d88cfe881ae32        refs/pull/51/head
e7d1208bd09aeb9a3e02f1cccc9155f794744924        refs/pull/52/head
a4250408801a8f22056688e43377a3b29f362e38        refs/pull/53/head
720abfe52565e0054f70d1b56f399243d6c9f9ef        refs/pull/54/head
422470b4d3b5bdcf67b9cfef72e4fcd082a94586        refs/pull/55/head
c15e17a142550c7a83db98924faf6590d41431d8        refs/pull/56/head
27edb32d9e76dd64576443c9fdb923df0437e71f        refs/pull/57/head
cec8fd3d05b504b5d855da77aa24a0e6a535ed53        refs/pull/58/head
65bbef9c6b2d5611d1eb831473fede49613ccc3a        refs/pull/59/head
76a3a64ce035122d82ab33dacba84cefea848549        refs/pull/6/head
167f7ebe1b9f42676fb5a436863fee92571c7382        refs/pull/60/head
86c530aeafefd133675ca28e7373e712de483152        refs/pull/61/head
66b15a94ea1d1e4528f2266456044048c6979d14        refs/pull/62/head
61ebf46cc0f04df3a48b883f9dca530f2c2e4978        refs/pull/63/head
b58b7a289d6abe4e5e658ce053af3e332b85af21        refs/pull/64/head
220f9fd0dd8371e05063cc9860e9f68ae2ac2732        refs/pull/65/head
3ea035b50632e1859a0f0f48078f70eea27ff741        refs/pull/66/head
d0864c20647adcfb5220048a344d9b356d5902af        refs/pull/67/head
f55a6408cfc1c76ad223bceb3ddfdcd438f7c1b1        refs/pull/68/head
8d47ddbec8be73ff243111e641c4d6adac4bce55        refs/pull/69/head
f0e466f97b8410533661369f74d89e4c889529f3        refs/pull/7/head
c061431bb2af33b6795b9bf1b4ca30eef869b991        refs/pull/70/head
82439cad98a029d26f55fbbd906392b356694b7b        refs/pull/71/head
f36d7a7fa3c6ba33edfdd44a873aabe305c8050e        refs/pull/72/head
eb4aea94daf5643fb146ec989303f387e8b035b7        refs/pull/73/head
fcbf5629f56772f2be9f6581a64d7b7628dcc683        refs/pull/74/head
5aa58efd64d2bb9cf26d90ee0018278290445dc9        refs/pull/75/head
e23ac47096b81cbb5a6e583e572171fee299f6d7        refs/pull/76/head
427e0d9bf8415a77ed0ad1461bb74ff99237ed94        refs/pull/77/head
f5ffd14d9c3f5ddcdf746791c2348b84e43cc4d5        refs/pull/78/head
9f0bb0d3a493970454b293434e5cff067f8f2239        refs/pull/79/head
ec1f55dbc7d854c17174781a2836a7acd96159e3        refs/pull/8/head
b2fbf2e2dbaf965bc71f0d71c5da0b69e9865eb5        refs/pull/80/head
dccd30efde3fa3e41790e2ed80024b8f19f56cca        refs/pull/81/head
4af1f58e705aa632b4da0c98b0c46e410608fc02        refs/pull/82/head
c95218e908bf5994901f4a5983d8470654d2787b        refs/pull/83/head
fa7b0a114e37adce4cd46caa8aeed67a4a0d19d0        refs/pull/84/head
14832f457d34960219c0f1c56cd34837de8f4f37        refs/pull/85/head
a8e3408cc4345b05caa086d812fb7f2a65bbe5e1        refs/pull/86/head
14d592f580a8baad7a487e77d8f87cc0af0414a2        refs/pull/87/head
5d2d3b2f45264e7a875ef0b5a627b57d10143807        refs/pull/88/head
0a44eac90f29cca422388082970e929ca6777475        refs/pull/89/head
021993cc8ddab925f073d35361f53000623cf787        refs/pull/9/head
a71de96aea117a4f41793ca071c1cb666c548783        refs/pull/90/head
07ab33477a04909417d09e0cac3fb532bcf5a6b1        refs/pull/91/head
0ce3e014066a24db1592930c64a3c96abbefef42        refs/pull/92/head
1f717bf4a7351f2e271f714525e19f78a296eba1        refs/pull/93/head
3c99190611c3c8d4e271b2fd952c1a6efa85fd9f        refs/pull/94/head
81179092f214b00118b6372396c5632ee831328e        refs/pull/95/head
61e0d23921c1a1ae1df19caf73c41dd97741c1ff        refs/pull/96/head
798cf1cf23ec88ecb659e12d433e28133de93087        refs/pull/97/head
25bcf3954a7248b0ae98b0ae35dc13c75c283b46        refs/pull/98/head
95ac78c59b3a3e5074ab77e0d8cd87327a0c3e95        refs/pull/99/head
zaid@NISBFIN14615-P TA-Nucleus  % 