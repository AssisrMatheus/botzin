# T3 Code provider routing

> **Status:** Built

The orchestrator uses T3 Code capability discovery to build the provider pool before delegation. The picker samples
eligible provider families and the dispatch skill assigns models and effort by task complexity. Claude joins the pool
when T3 Code reports it eligible. The capability response carries launch eligibility and the model catalog. Quota
exhaustion is handled when reported by the runtime.
