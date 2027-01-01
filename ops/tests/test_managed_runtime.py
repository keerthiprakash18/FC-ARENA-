import importlib.util
from pathlib import Path
import unittest
import hashlib
import json
import tempfile
import stat
from unittest.mock import patch
from types import SimpleNamespace

path=Path(__file__).resolve().parents[1]/'release/managed_runtime.py'
spec=importlib.util.spec_from_file_location('managed_runtime',path)
runtime=importlib.util.module_from_spec(spec);spec.loader.exec_module(runtime)

class ManagedRuntimeTests(unittest.TestCase):
    def test_fantasy_release_requires_reviewed_sql_schema_and_separate_owner_proof(self):
        from unittest.mock import patch
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.FANTASY_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.standing_adjustment_baseline_schema(runtime.standing_adjustment_match_baseline_schema(runtime.fc_mobile_baseline_schema(runtime.match_chat_baseline_schema(runtime.predictions_bounties_baseline_schema(runtime.league_chat_dm_baseline_schema(runtime.event_cup_baseline_schema(runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n'))))))).replace(runtime.COIN_ECONOMY_WALLET_LINES,b'',1))).replace(runtime.CLUB_LOGO_SCHEMA_FIELD,b'',1)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.FANTASY_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.FANTASY_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            baseline=b'reviewed baseline schema'
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.FANTASY_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            baseline_hash=hashlib.sha256(baseline).hexdigest()
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':baseline_hash,
                'candidateSchemaSha256':runtime.FANTASY_SCHEMA_HASH,'migrationSha256':runtime.FANTASY_MIGRATION_HASH}
            with patch.object(runtime,'FANTASY_BASELINE_SCHEMA_HASH',baseline_hash):
                runtime.require_schema_parity(old,new,proof)
                with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
                with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
                (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// unrelated change')
                with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
                (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
                migration.write_bytes(sql+b'\n-- unreviewed SQL')
                with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_arena_club_logo_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.CLUB_LOGO_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.standing_adjustment_baseline_schema(runtime.standing_adjustment_match_baseline_schema(runtime.fc_mobile_baseline_schema(runtime.match_chat_baseline_schema(runtime.predictions_bounties_baseline_schema(runtime.league_chat_dm_baseline_schema(runtime.event_cup_baseline_schema(runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n'))))))).replace(runtime.COIN_ECONOMY_WALLET_LINES,b'',1)))
        baseline=candidate.replace(runtime.CLUB_LOGO_SCHEMA_FIELD,b'',1)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.CLUB_LOGO_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.CLUB_LOGO_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.CLUB_LOGO_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.CLUB_LOGO_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.CLUB_LOGO_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.CLUB_LOGO_SCHEMA_HASH,'migrationSha256':runtime.CLUB_LOGO_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_standing_adjustment_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.STANDING_ADJ_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.standing_adjustment_match_baseline_schema(runtime.fc_mobile_baseline_schema(runtime.match_chat_baseline_schema(runtime.predictions_bounties_baseline_schema(runtime.league_chat_dm_baseline_schema(runtime.event_cup_baseline_schema(runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n'))))))).replace(runtime.COIN_ECONOMY_WALLET_LINES,b'',1))
        baseline=runtime.standing_adjustment_baseline_schema(candidate)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.STANDING_ADJ_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.STANDING_ADJ_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.STANDING_ADJ_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.STANDING_ADJ_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.STANDING_ADJ_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.STANDING_ADJ_SCHEMA_HASH,'migrationSha256':runtime.STANDING_ADJ_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration.write_bytes(sql+b'\n-- unreviewed SQL')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_standing_adjustment_match_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.STANDING_ADJ_MATCH_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.fc_mobile_baseline_schema(runtime.match_chat_baseline_schema(runtime.predictions_bounties_baseline_schema(runtime.league_chat_dm_baseline_schema(runtime.event_cup_baseline_schema(runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n'))))))).replace(runtime.COIN_ECONOMY_WALLET_LINES,b'',1)
        baseline=runtime.standing_adjustment_match_baseline_schema(candidate)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.STANDING_ADJ_MATCH_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.STANDING_ADJ_MATCH_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.STANDING_ADJ_MATCH_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.STANDING_ADJ_MATCH_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.STANDING_ADJ_MATCH_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.STANDING_ADJ_MATCH_SCHEMA_HASH,'migrationSha256':runtime.STANDING_ADJ_MATCH_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration.write_bytes(sql+b'\n-- unreviewed SQL')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_coin_economy_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.COIN_ECONOMY_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.fc_mobile_baseline_schema(runtime.match_chat_baseline_schema(runtime.predictions_bounties_baseline_schema(runtime.league_chat_dm_baseline_schema(runtime.event_cup_baseline_schema(runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n')))))))
        baseline=candidate.replace(runtime.COIN_ECONOMY_WALLET_LINES,b'',1)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.COIN_ECONOMY_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.COIN_ECONOMY_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.COIN_ECONOMY_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.COIN_ECONOMY_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.COIN_ECONOMY_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.COIN_ECONOMY_SCHEMA_HASH,'migrationSha256':runtime.COIN_ECONOMY_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration.write_bytes(sql+b'\n-- unreviewed SQL')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_fc_mobile_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.FC_MOBILE_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.match_chat_baseline_schema(runtime.predictions_bounties_baseline_schema(runtime.league_chat_dm_baseline_schema(runtime.event_cup_baseline_schema(runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n'))))))
        baseline=runtime.fc_mobile_baseline_schema(candidate)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.FC_MOBILE_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.FC_MOBILE_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.FC_MOBILE_SCHEMA_HASH)
        self.assertIn('FC_MOBILE_SYNC_ENABLED',runtime.SECONDARY_FLAGS)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.FC_MOBILE_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.FC_MOBILE_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.FC_MOBILE_SCHEMA_HASH,'migrationSha256':runtime.FC_MOBILE_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration.write_bytes(sql+b'\n-- unreviewed SQL')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_match_chat_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.MATCH_CHAT_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.predictions_bounties_baseline_schema(runtime.league_chat_dm_baseline_schema(runtime.event_cup_baseline_schema(runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n')))))
        baseline=runtime.match_chat_baseline_schema(candidate)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.MATCH_CHAT_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.MATCH_CHAT_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.MATCH_CHAT_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.MATCH_CHAT_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.MATCH_CHAT_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.MATCH_CHAT_SCHEMA_HASH,'migrationSha256':runtime.MATCH_CHAT_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration.write_bytes(sql+b'\n-- unreviewed SQL')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_predictions_bounties_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.PREDICTIONS_BOUNTIES_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.league_chat_dm_baseline_schema(runtime.event_cup_baseline_schema(runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n'))))
        baseline=runtime.predictions_bounties_baseline_schema(candidate)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.PREDICTIONS_BOUNTIES_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.PREDICTIONS_BOUNTIES_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.PREDICTIONS_BOUNTIES_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.PREDICTIONS_BOUNTIES_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.PREDICTIONS_BOUNTIES_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.PREDICTIONS_BOUNTIES_SCHEMA_HASH,'migrationSha256':runtime.PREDICTIONS_BOUNTIES_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration.write_bytes(sql+b'\n-- unreviewed SQL')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_league_chat_dm_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.LEAGUE_CHAT_DM_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.event_cup_baseline_schema(runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n')))
        baseline=runtime.league_chat_dm_baseline_schema(candidate)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.LEAGUE_CHAT_DM_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.LEAGUE_CHAT_DM_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.LEAGUE_CHAT_DM_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.LEAGUE_CHAT_DM_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.LEAGUE_CHAT_DM_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.LEAGUE_CHAT_DM_SCHEMA_HASH,'migrationSha256':runtime.LEAGUE_CHAT_DM_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration.write_bytes(sql+b'\n-- unreviewed SQL')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_event_cup_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.EVENT_CUP_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=runtime.whatsapp_group_url_baseline_schema((root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n'))
        baseline=runtime.event_cup_baseline_schema(candidate)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.EVENT_CUP_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.EVENT_CUP_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.EVENT_CUP_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.EVENT_CUP_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.EVENT_CUP_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.EVENT_CUP_SCHEMA_HASH,'migrationSha256':runtime.EVENT_CUP_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration.write_bytes(sql+b'\n-- unreviewed SQL')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_whatsapp_group_url_migration_requires_reviewed_sql_and_owner_proof(self):
        root=Path(__file__).resolve().parents[2]
        sql=(root/'apps/api/prisma'/runtime.WHATSAPP_GROUP_URL_MIGRATION).read_bytes().replace(b'\r\n',b'\n')
        candidate=(root/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n')
        baseline=runtime.whatsapp_group_url_baseline_schema(candidate)
        self.assertEqual(hashlib.sha256(sql).hexdigest(),runtime.WHATSAPP_GROUP_URL_MIGRATION_HASH)
        self.assertEqual(hashlib.sha256(baseline).hexdigest(),runtime.WHATSAPP_GROUP_URL_BASELINE_SCHEMA_HASH)
        self.assertEqual(hashlib.sha256(candidate).hexdigest(),runtime.WHATSAPP_GROUP_URL_SCHEMA_HASH)
        with tempfile.TemporaryDirectory() as directory:
            old,new=Path(directory)/'old',Path(directory)/'new'
            for folder in [old,new]:
                (folder/'apps/api/prisma').mkdir(parents=True)
            (old/'apps/api/prisma/schema.prisma').write_bytes(baseline)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration=new/'apps/api/prisma'/runtime.WHATSAPP_GROUP_URL_MIGRATION
            migration.parent.mkdir(parents=True);migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),
                'candidateRuntime':str(new.resolve()),'baselineSchemaSha256':runtime.WHATSAPP_GROUP_URL_BASELINE_SCHEMA_HASH,
                'candidateSchemaSha256':runtime.WHATSAPP_GROUP_URL_SCHEMA_HASH,'migrationSha256':runtime.WHATSAPP_GROUP_URL_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'\n// extra change')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            (new/'apps/api/prisma/schema.prisma').write_bytes(candidate)
            migration.write_bytes(sql+b'\n-- unreviewed SQL')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_announcement_phases_require_exact_schema_sql_and_owner_approval(self):
        full=runtime.whatsapp_group_url_baseline_schema((path.parents[2]/'apps/api/prisma/schema.prisma').read_bytes().replace(b'\r\n',b'\n'))
        bridge=runtime.announcement_baseline_schema(full,runtime.ANNOUNCEMENT_SCOPE_MIGRATION)
        original=bridge
        for line in runtime.ANNOUNCEMENT_ENUM_LINES:original=original.replace(line,b'',1)
        for migration,checksum,baseline,candidate in [
          (runtime.ANNOUNCEMENT_COMPAT_MIGRATION,runtime.ANNOUNCEMENT_COMPAT_HASH,original,bridge),
          (runtime.ANNOUNCEMENT_SCOPE_MIGRATION,runtime.ANNOUNCEMENT_SCOPE_HASH,bridge,full),
        ]:
            with self.subTest(migration=migration),tempfile.TemporaryDirectory() as raw:
                old,new=Path(raw)/'old',Path(raw)/'new'
                for root,content in [(old,baseline),(new,candidate)]:
                    folder=root/'apps/api/prisma';(folder/'migrations/old').mkdir(parents=True)
                    (folder/'schema.prisma').write_bytes(content);(folder/'migrations/old/migration.sql').write_bytes(b'unchanged history')
                added=new/'apps/api/prisma'/migration;added.parent.mkdir()
                sql=(path.parents[2]/'apps/api/prisma'/migration).read_bytes();added.write_bytes(sql)
                proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),'candidateRuntime':str(new.resolve()),
                  'baselineSchemaSha256':hashlib.sha256(baseline).hexdigest(),'candidateSchemaSha256':hashlib.sha256(candidate).hexdigest(),'migrationSha256':checksum}
                runtime.require_schema_parity(old,new,proof)
                with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
                with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'approvedBy':'agent'})
                (new/'apps/api/prisma/schema.prisma').write_bytes(candidate+b'// unreviewed change\n')
                with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
                (new/'apps/api/prisma/schema.prisma').write_bytes(candidate);added.write_bytes(b'DROP TABLE users;')
                with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_staging_proof_requires_exact_successful_fresh_candidate_and_baseline(self):
        with tempfile.TemporaryDirectory() as raw:
            stage=Path(raw);candidate=stage/'runtime';candidate.mkdir();source=stage/'staging-proof.json'
            now=runtime.dt.datetime(2026,11,26,5,30,tzinfo=runtime.dt.timezone.utc)
            proof={'status':'PASS','release':'candidate','baselineRelease':'baseline','verifiedAtUtc':now.isoformat(),
              'crossInstanceRedis':True,'replicaFailover':True,'realBrowser':True,'realAuthenticatedAPI':True}
            actual_stat=Path.stat
            def private_stat(file,*args,**kwargs):
                if file==source:return SimpleNamespace(st_uid=0,st_mode=stat.S_IFREG|0o600)
                return actual_stat(file,*args,**kwargs)
            with patch.object(Path,'stat',private_stat):
                source.write_text(json.dumps(proof))
                self.assertEqual(runtime.require_staging_proof(source,candidate,'candidate','baseline',now),proof)
                invalid=[('status','FAILED'),('release','different'),('baselineRelease','old-baseline'),
                  ('realBrowser','true'),('replicaFailover',1),('crossInstanceRedis',False),('realAuthenticatedAPI',False),
                  ('verifiedAtUtc',(now-runtime.dt.timedelta(hours=25)).isoformat()),
                  ('verifiedAtUtc',(now+runtime.dt.timedelta(minutes=6)).isoformat()),
                  ('verifiedAtUtc',now.replace(tzinfo=None).isoformat())]
                for key,value in invalid:
                    source.write_text(json.dumps({**proof,key:value}))
                    with self.subTest(key=key,value=value),self.assertRaises(AssertionError):
                        runtime.require_staging_proof(source,candidate,'candidate','baseline',now)

    def test_staging_proof_rejects_untrusted_files_and_another_candidate_stage(self):
        with tempfile.TemporaryDirectory() as raw:
            stage=Path(raw);candidate=stage/'runtime';candidate.mkdir();source=stage/'staging-proof.json'
            source.write_text('{}')
            with self.assertRaises(AssertionError):
                runtime.require_staging_proof(source,stage/'different/runtime','candidate','baseline')
            with patch.object(Path,'is_symlink',return_value=True),self.assertRaises(AssertionError):
                runtime.require_staging_proof(source,candidate,'candidate','baseline')
            actual_stat=Path.stat
            for owner,mode in [(1000,0o600),(0,0o644)]:
                def untrusted_stat(file,*args,**kwargs):
                    if file==source:return SimpleNamespace(st_uid=owner,st_mode=stat.S_IFREG|mode)
                    return actual_stat(file,*args,**kwargs)
                with self.subTest(owner=owner,mode=mode),patch.object(Path,'stat',untrusted_stat),self.assertRaises(AssertionError):
                    runtime.require_staging_proof(source,candidate,'candidate','baseline')

    def test_storage_admission_blocks_activation_before_any_mutation(self):
        with patch.object(runtime.os,'geteuid',return_value=0,create=True), \
             patch.object(runtime.socket,'gethostname',return_value='fcarena-prod'), \
             patch.object(runtime.Path,'exists',return_value=True), \
             patch.object(runtime,'command',side_effect=RuntimeError('low disk')) as command:
            with self.assertRaisesRegex(RuntimeError,'low disk'):
                runtime.activate(SimpleNamespace())
            command.assert_called_once_with(['/usr/bin/python3','/opt/fcarena-ops/release/storage_retention.py','preflight'])

    def test_historical_checksums_accept_only_equivalent_line_endings(self):
        with tempfile.TemporaryDirectory() as raw:
            file=Path(raw)/'migration.sql';lf=b'CREATE TABLE example (id int);\n';crlf=lf.replace(b'\n',b'\r\n')
            file.write_bytes(lf)
            allowed=runtime.migration_checksums(file)
            self.assertEqual(allowed,{hashlib.sha256(lf).hexdigest(),hashlib.sha256(crlf).hexdigest()})
            file.write_bytes(crlf);self.assertEqual(runtime.migration_checksums(file),allowed)
            self.assertNotIn(hashlib.sha256(b'DROP TABLE example;\n').hexdigest(),allowed)

    def test_schema_change_requires_bound_additive_migration_approval(self):
        with tempfile.TemporaryDirectory() as raw:
            root=Path(raw);old=root/'old';new=root/'new'
            for folder in [old,new]:
                schema=folder/'apps/api/prisma';(schema/'migrations/old').mkdir(parents=True)
                (schema/'schema.prisma').write_bytes(b'baseline')
                (schema/'migrations/old/migration.sql').write_bytes(b'baseline migration')
            runtime.require_schema_parity(old,new)
            schema=new/'apps/api/prisma';(schema/'schema.prisma').write_bytes(b'candidate')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            migration=schema/runtime.SOCIAL_MIGRATION;migration.parent.mkdir()
            migration.write_bytes((path.parents[2]/'apps/api/prisma'/runtime.SOCIAL_MIGRATION).read_bytes())
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),'candidateRuntime':str(new.resolve()),
              'baselineSchemaSha256':hashlib.sha256(b'baseline').hexdigest(),'candidateSchemaSha256':hashlib.sha256(b'candidate').hexdigest(),
              'migrationSha256':runtime.SOCIAL_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            for key,value in [('approvedBy','agent'),('status','PENDING'),('candidateSchemaSha256','wrong'),('baselineRuntime','other')]:
                with self.subTest(key=key),self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,key:value})
            migration.write_bytes(b'DROP TABLE users;')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            migration.write_bytes((path.parents[2]/'apps/api/prisma'/runtime.SOCIAL_MIGRATION).read_bytes())
            (schema/'migrations/old/migration.sql').write_bytes(b'changed history')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_applied_migration_proof_requires_fresh_recovery_and_exact_live_ledger(self):
        with tempfile.TemporaryDirectory() as raw:
            candidate=Path(raw);migration=candidate/'apps/api/prisma'/runtime.SOCIAL_MIGRATION;migration.parent.mkdir(parents=True)
            migration.write_bytes((path.parents[2]/'apps/api/prisma'/runtime.SOCIAL_MIGRATION).read_bytes())
            now=runtime.dt.datetime.now(runtime.dt.timezone.utc)
            ledger=[{'migration_name':migration.parent.name,'checksum':runtime.SOCIAL_MIGRATION_HASH,'finished':True,'rolled_back':False}]
            proof={'release':'candidate','baselineRelease':'baseline','approvedBy':'owner','status':'APPLIED_AND_VERIFIED','approvedAt':now.isoformat(),
              'rehearsal':'rehearsal.json','backupSha256':'backup','appliedLedger':ledger,'migrationSha256':runtime.SOCIAL_MIGRATION_HASH}
            rehearsal={'status':'PASS','release':'candidate','baselineRelease':'baseline','migrationSha256':runtime.SOCIAL_MIGRATION_HASH,
              'postgresMajor':17,'existingDataPreserved':True,'baselineAfterMigrationHealthy':True,'candidateAfterMigrationHealthy':True}
            backup={'latestSha256':'backup','latestFile':'archive.gpg','lastLocalBackupAt':now.isoformat(),'unavailableProviderAssets':0}
            receipt={'sha256':'backup','file':'archive.gpg','lastVerifiedRestoreAt':now.isoformat()}
            def read(file,*args,**kwargs):
                return json.dumps({'approval.json':proof,'rehearsal.json':rehearsal,'latest.json':backup,'offhost-receipt.json':receipt}[file.name])
            actual_stat=Path.stat
            def private_stat(file,*args,**kwargs):
                if file.name=='approval.json':return SimpleNamespace(st_uid=0,st_mode=0o600)
                return actual_stat(file,*args,**kwargs)
            with patch.object(Path,'stat',private_stat),patch.object(Path,'is_symlink',return_value=False),patch.object(Path,'read_text',read),patch.object(runtime,'command',return_value=json.dumps(ledger)) as query:
                self.assertTrue(candidate.is_dir())
                self.assertEqual(runtime.approved_schema_proof('approval.json',candidate,'candidate','baseline'),proof)
                query.return_value='[]'
                with self.assertRaises(AssertionError):runtime.approved_schema_proof('approval.json',candidate,'candidate','baseline')
                query.return_value=json.dumps(ledger);receipt['file']='older.gpg'
                with self.assertRaises(AssertionError):runtime.approved_schema_proof('approval.json',candidate,'candidate','baseline')
                receipt['file']='archive.gpg';rehearsal['postgresMajor']=18
                with self.assertRaises(AssertionError):runtime.approved_schema_proof('approval.json',candidate,'candidate','baseline')
                rehearsal['postgresMajor']=17;proof['approvedAt']=(now-runtime.dt.timedelta(days=2)).isoformat()
                with self.assertRaises(AssertionError):runtime.approved_schema_proof('approval.json',candidate,'candidate','baseline')

    def test_duo_transition_accepts_only_exact_nullable_field_and_reviewed_sql(self):
        with tempfile.TemporaryDirectory() as raw:
            root=Path(raw);old=root/'old';new=root/'new';baseline=b'model Match {\n  id String @id\n}\n'
            candidate=baseline.replace(b'}\n',runtime.DUO_SCHEMA_FIELD+b'}\n')
            for folder,content in [(old,baseline),(new,candidate)]:
                schema=folder/'apps/api/prisma';(schema/'migrations/old').mkdir(parents=True)
                (schema/'schema.prisma').write_bytes(content)
                (schema/'migrations/old/migration.sql').write_bytes(b'baseline migration')
            schema=new/'apps/api/prisma';migration=schema/runtime.DUO_MIGRATION;migration.parent.mkdir()
            sql=(path.parents[2]/'apps/api/prisma'/runtime.DUO_MIGRATION).read_bytes();migration.write_bytes(sql)
            proof={'status':'APPLIED_AND_VERIFIED','approvedBy':'owner','baselineRuntime':str(old.resolve()),'candidateRuntime':str(new.resolve()),
              'baselineSchemaSha256':hashlib.sha256(baseline).hexdigest(),'candidateSchemaSha256':hashlib.sha256(candidate).hexdigest(),'migrationSha256':runtime.DUO_MIGRATION_HASH}
            runtime.require_schema_parity(old,new,proof)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new)
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,{**proof,'migrationSha256':runtime.SOCIAL_MIGRATION_HASH})
            migration.write_bytes(b'ALTER TABLE matches DROP COLUMN id;')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)
            migration.write_bytes(sql);(schema/'schema.prisma').write_bytes(candidate.replace(b'id String',b'id Int'))
            changed={**proof,'candidateSchemaSha256':hashlib.sha256((schema/'schema.prisma').read_bytes()).hexdigest()}
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,changed)
            (schema/'schema.prisma').write_bytes(candidate)
            extra=schema/runtime.SOCIAL_MIGRATION;extra.parent.mkdir();extra.write_bytes(b'extra')
            with self.assertRaises(AssertionError):runtime.require_schema_parity(old,new,proof)

    def test_rollback_preserves_long_override_under_short_disabled_name(self):
        target=Path('/etc/systemd/system/fcarena-web.service.d')/('z'*235+'-managed.conf')
        disabled=runtime.disabled_override_path(target,1)
        self.assertEqual(disabled.parent,target.parent)
        self.assertLess(len(disabled.name),100)
        self.assertTrue(disabled.name.endswith('.disabled'))
    def test_reload_verification_waits_for_both_replicas_and_never_accepts_only_primary(self):
        from unittest.mock import Mock
        def response(instance):return {'data':{'runtime':{'release':'sha','instance':instance}}}
        probe=Mock(side_effect=[response('api-primary')]*15+[response('api-secondary')])
        self.assertEqual(runtime.verify_public_replicas('sha',probe,lambda _:None),{'api-primary','api-secondary'})
        with self.assertRaises(AssertionError):runtime.verify_public_replicas('sha',lambda:response('api-primary'),lambda _:None)
    def test_override_fits_actual_long_legacy_filenames_and_sorts_last(self):
        old=['z'*227+'-birthday-v6-alignment.conf','z'*228+'-audit-c2dcf148fae8.conf']
        name=runtime.managed_override_name(old)
        self.assertLessEqual(len(name),255)
        self.assertTrue(all(name>prior for prior in old))
    def test_environment_preserves_literal_secrets_without_shell_expansion(self):
        encoded=runtime.encode_environment({'PRIVATE_KEY':'line1\nline2', 'VALUE':'$HOME `id` "quote" \\path', 'INVOCATION_ID':'omit'})
        self.assertIn('PRIVATE_KEY="line1\nline2"',encoded)
        self.assertIn('$HOME `id` \\"quote\\" \\\\path',encoded)
        self.assertNotIn('INVOCATION_ID',encoded)
        with self.assertRaises(AssertionError):runtime.encode_environment({'BAD\nNAME':'value'})
    def test_proxy_preserves_routes_and_does_not_replay_accepted_writes(self):
        old='location /api/ { proxy_pass http://127.0.0.1:4000; proxy_connect_timeout 60s; proxy_read_timeout 120s; }'
        new=runtime.proxy_changes(Path('fcarena-api'),old)
        self.assertIn('proxy_pass http://fcarena_api_runtime;',new)
        self.assertIn('proxy_connect_timeout 2s;',new)
        self.assertIn('proxy_read_timeout 120s;',new)
        self.assertNotIn('non_idempotent',new+runtime.UPSTREAMS)
        self.assertIn('127.0.0.1:4001',runtime.UPSTREAMS)
        self.assertIn('127.0.0.1:3001',runtime.UPSTREAMS)
    def test_instances_have_bounded_memory_and_stable_api_storage(self):
        api=runtime.service('api','secondary',Path('/opt/runtime/apps/web/.next/cache'))
        self.assertIn('WorkingDirectory=/opt/fcarena/apps/api',api)
        self.assertIn('MemoryMax=1280M',api)
        self.assertIn('Slice=fcarena-app.slice',api)
        self.assertIn('User=fcarena-api',api)
        self.assertIn('OCR_WORKER_ENABLED',runtime.SECONDARY_FLAGS)
        self.assertIn('PUSH_ENABLED',runtime.SECONDARY_FLAGS)

if __name__=='__main__':unittest.main()
