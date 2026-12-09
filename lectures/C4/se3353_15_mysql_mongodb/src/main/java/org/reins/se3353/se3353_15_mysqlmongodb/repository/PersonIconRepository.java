package org.reins.se3353.se3353_15_mysqlmongodb.repository;

import org.reins.se3353.se3353_15_mysqlmongodb.entity.PersonIcon;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.data.rest.core.annotation.RepositoryRestResource;

public interface PersonIconRepository extends MongoRepository<PersonIcon, Integer> {

}
