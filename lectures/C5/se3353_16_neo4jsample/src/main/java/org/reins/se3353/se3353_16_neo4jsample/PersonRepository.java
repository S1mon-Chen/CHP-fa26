package org.reins.se3353.se3353_16_neo4jsample;

import java.util.List;
import org.springframework.data.neo4j.repository.Neo4jRepository;
import org.springframework.data.neo4j.repository.query.Query;

import static org.neo4j.cypherdsl.core.StatementCatalog.Clause.MATCH;

public interface PersonRepository extends Neo4jRepository<Person, String> {

	Person findByName(String name);
	List<Person> findByTeammatesName(String name);

	@Query(value = "MATCH (person:Person) - [:TEAMMATE]->(teammate) - [:TEAMMATE]->(teammates) WHERE person.name=$0 RETURN teammates")
	List<Person> findByTmofTm(String name);
}
